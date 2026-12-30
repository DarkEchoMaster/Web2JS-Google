import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
} from 'firebase/auth';
import { auth } from './firebase.ts';

export const GOOGLE_CALENDAR_SCOPE =
  'https://www.googleapis.com/auth/calendar.events';
export const GOOGLE_GMAIL_SEND_SCOPE =
  'https://www.googleapis.com/auth/gmail.send';
export const GOOGLE_SHEETS_SCOPE =
  'https://www.googleapis.com/auth/spreadsheets';
export const GOOGLE_DRIVE_FILE_SCOPE =
  'https://www.googleapis.com/auth/drive.file';
export const GOOGLE_DOCS_SCOPE =
  'https://www.googleapis.com/auth/documents';
export const GOOGLE_SLIDES_SCOPE =
  'https://www.googleapis.com/auth/presentations';

export const WORKSPACE_SCOPES = [
  GOOGLE_CALENDAR_SCOPE,
  GOOGLE_GMAIL_SEND_SCOPE,
  GOOGLE_SHEETS_SCOPE,
  GOOGLE_DRIVE_FILE_SCOPE,
  GOOGLE_DOCS_SCOPE,
  GOOGLE_SLIDES_SCOPE,
];

const workspaceProvider = new GoogleAuthProvider();
for (const scope of WORKSPACE_SCOPES) {
  workspaceProvider.addScope(scope);
}
workspaceProvider.setCustomParameters({ prompt: 'consent select_account' });

// Access token is kept strictly in memory — never stored in localStorage or sessionStorage.
let cachedAccessToken: string | null = null;
let cachedAccountEmail: string | null = null;
const listeners = new Set<() => void>();

function notifyListeners() {
  listeners.forEach((cb) => cb());
}

onAuthStateChanged(auth, (user) => {
  if (!user) {
    cachedAccessToken = null;
    cachedAccountEmail = null;
    notifyListeners();
  }
});

export class WorkspaceAuthError extends Error {
  status: number;
  constructor(message: string, status = 401) {
    super(message);
    this.name = 'WorkspaceAuthError';
    this.status = status;
  }
}

export function subscribeGoogleWorkspaceState(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function isGoogleWorkspaceConnected(): boolean {
  return Boolean(cachedAccessToken);
}

export function getGoogleWorkspaceEmail(): string | null {
  return cachedAccessToken ? cachedAccountEmail : null;
}

export function getGoogleWorkspaceAccessToken(): string | null {
  return cachedAccessToken;
}

export async function connectGoogleWorkspace(): Promise<{
  email: string | null;
  accessToken: string;
}> {
  const result = await signInWithPopup(auth, workspaceProvider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  if (!credential?.accessToken) {
    throw new Error(
      'Could not obtain Google Workspace permission. Please try again.'
    );
  }
  cachedAccessToken = credential.accessToken;
  cachedAccountEmail = result.user.email || result.user.displayName || null;
  notifyListeners();
  return { email: cachedAccountEmail, accessToken: cachedAccessToken };
}

export function disconnectGoogleWorkspace(): void {
  cachedAccessToken = null;
  cachedAccountEmail = null;
  notifyListeners();
}

async function workspaceFetch(
  url: string,
  init: RequestInit = {},
  serviceLabel = 'Google Workspace'
): Promise<Response> {
  if (!cachedAccessToken) {
    throw new WorkspaceAuthError(`${serviceLabel} is not connected.`, 401);
  }
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${cachedAccessToken}`);

  const res = await fetch(url, { ...init, headers });

  if (res.status === 401) {
    disconnectGoogleWorkspace();
    throw new WorkspaceAuthError(
      `Your ${serviceLabel} session expired. Please sign in again.`,
      401
    );
  }

  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as {
      error?: { message?: string };
    };
    const msg =
      body.error?.message ||
      `${serviceLabel} request failed (${res.status}).`;
    if (res.status === 403 && /insufficient.*scope/i.test(msg)) {
      throw new WorkspaceAuthError(
        `Please reconnect Google Workspace to grant ${serviceLabel} permission.`,
        403
      );
    }
    throw new Error(msg);
  }

  return res;
}

// ---------------------------------------------------------------------------
// Gmail API (send-only scope: gmail.send)
// ---------------------------------------------------------------------------

export interface SendGmailInput {
  to: string;
  subject: string;
  body: string;
  replyTo?: string;
}

export interface SendGmailResult {
  id: string;
  threadId?: string;
}

function sanitizeHeaderValue(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}

function toBase64Url(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function encodeMimeHeader(value: string): string {
  const clean = sanitizeHeaderValue(value);
  if (/^[\x20-\x7E]*$/.test(clean)) return clean;
  const bytes = new TextEncoder().encode(clean);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return `=?UTF-8?B?${btoa(binary)}?=`;
}

export async function sendGmailMessage(
  input: SendGmailInput
): Promise<SendGmailResult> {
  const to = sanitizeHeaderValue(input.to);
  if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
    throw new Error('Please provide a valid recipient email address.');
  }
  const subject = encodeMimeHeader(input.subject || 'Message from web2js');
  const lines = [
    `To: ${to}`,
    `Subject: ${subject}`,
    ...(input.replyTo ? [`Reply-To: ${sanitizeHeaderValue(input.replyTo)}`] : []),
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: 8bit',
    '',
    String(input.body || ''),
  ];
  const raw = toBase64Url(lines.join('\r\n'));

  const res = await workspaceFetch(
    'https://gmail.googleapis.com/gmail/v1/users/me/messages/send',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ raw }),
    },
    'Gmail'
  );
  return (await res.json()) as SendGmailResult;
}

// ---------------------------------------------------------------------------
// Google Sheets API (spreadsheets + drive.file scopes)
// ---------------------------------------------------------------------------

export interface WorkspaceDriveFile {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime?: string;
  webViewLink?: string;
  size?: string;
}

export interface SpreadsheetSummary {
  spreadsheetId: string;
  title: string;
  spreadsheetUrl?: string;
  firstSheetTitle: string;
}

export async function listAppSpreadsheets(
  maxResults = 12
): Promise<WorkspaceDriveFile[]> {
  const q = encodeURIComponent(
    "mimeType='application/vnd.google-apps.spreadsheet' and trashed=false"
  );
  const fields = encodeURIComponent(
    'files(id,name,mimeType,modifiedTime,webViewLink)'
  );
  const res = await workspaceFetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&pageSize=${Math.min(
      Math.max(maxResults, 1),
      50
    )}&orderBy=modifiedTime%20desc&fields=${fields}`,
    {},
    'Google Sheets'
  );
  const data = (await res.json()) as { files?: WorkspaceDriveFile[] };
  return Array.isArray(data.files) ? data.files : [];
}

export async function getSpreadsheetFirstSheetTitle(
  spreadsheetId: string
): Promise<string> {
  const res = await workspaceFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}?fields=sheets.properties.title`,
    {},
    'Google Sheets'
  );
  const data = (await res.json()) as {
    sheets?: Array<{ properties?: { title?: string } }>;
  };
  const title = data.sheets?.[0]?.properties?.title;
  if (!title) {
    throw new Error('Could not find a sheet tab inside this spreadsheet.');
  }
  return title;
}

export async function createGoogleSpreadsheet(
  title: string,
  headers?: string[]
): Promise<SpreadsheetSummary> {
  const cleanTitle = title.trim() || 'web2js Submissions';
  const res = await workspaceFetch(
    'https://sheets.googleapis.com/v4/spreadsheets',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        properties: { title: cleanTitle },
      }),
    },
    'Google Sheets'
  );
  const data = (await res.json()) as {
    spreadsheetId: string;
    spreadsheetUrl?: string;
    properties?: { title?: string };
    sheets?: Array<{ properties?: { title?: string } }>;
  };
  const firstSheetTitle = data.sheets?.[0]?.properties?.title || 'Sheet1';

  if (headers && headers.length > 0 && data.spreadsheetId) {
    await appendGoogleSheetRow({
      spreadsheetId: data.spreadsheetId,
      sheetName: firstSheetTitle,
      values: headers,
    });
  }

  return {
    spreadsheetId: data.spreadsheetId,
    title: data.properties?.title || cleanTitle,
    spreadsheetUrl: data.spreadsheetUrl,
    firstSheetTitle,
  };
}

export interface AppendSheetRowInput {
  spreadsheetId: string;
  values: Array<string | number | boolean>;
  sheetName?: string;
}

export async function appendGoogleSheetRow(
  input: AppendSheetRowInput
): Promise<{ updatedRange?: string; sheetName: string }> {
  // Resolve actual tab name instead of assuming "Sheet1".
  const sheetName =
    input.sheetName || (await getSpreadsheetFirstSheetTitle(input.spreadsheetId));
  const escapedTab = sheetName.replace(/'/g, "''");
  const range = encodeURIComponent(`'${escapedTab}'!A1`);
  const res = await workspaceFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      input.spreadsheetId
    )}/values/${range}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        values: [input.values.map((v) => String(v ?? ''))],
      }),
    },
    'Google Sheets'
  );
  const data = (await res.json()) as {
    updates?: { updatedRange?: string };
  };
  return {
    updatedRange: data.updates?.updatedRange,
    sheetName,
  };
}

export async function readGoogleSheetRows(
  spreadsheetId: string,
  maxRows = 10
): Promise<{ sheetName: string; rows: string[][] }> {
  const sheetName = await getSpreadsheetFirstSheetTitle(spreadsheetId);
  const escapedTab = sheetName.replace(/'/g, "''");
  const range = encodeURIComponent(`'${escapedTab}'!A1:Z${Math.max(1, maxRows)}`);
  const res = await workspaceFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values/${range}`,
    {},
    'Google Sheets'
  );
  const data = (await res.json()) as { values?: string[][] };
  return {
    sheetName,
    rows: Array.isArray(data.values) ? data.values : [],
  };
}

// ---------------------------------------------------------------------------
// Google Drive API (drive.file scope — only files created/opened by web2js)
// ---------------------------------------------------------------------------

export async function listGoogleDriveFiles(
  maxResults = 15
): Promise<WorkspaceDriveFile[]> {
  const q = encodeURIComponent('trashed=false');
  const fields = encodeURIComponent(
    'files(id,name,mimeType,modifiedTime,webViewLink,size)'
  );
  const res = await workspaceFetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&pageSize=${Math.min(
      Math.max(maxResults, 1),
      50
    )}&orderBy=modifiedTime%20desc&fields=${fields}`,
    {},
    'Google Drive'
  );
  const data = (await res.json()) as { files?: WorkspaceDriveFile[] };
  return Array.isArray(data.files) ? data.files : [];
}

export interface CreateDriveFileInput {
  name: string;
  content: string;
  mimeType?: string;
}

export async function createGoogleDriveFile(
  input: CreateDriveFileInput
): Promise<WorkspaceDriveFile> {
  const name = input.name.trim() || 'web2js-note.txt';
  const mimeType = input.mimeType?.trim() || 'text/plain';
  const boundary = `web2js_${Date.now().toString(36)}`;
  const metadata = JSON.stringify({ name, mimeType });
  const body = [
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    metadata,
    `--${boundary}`,
    `Content-Type: ${mimeType}; charset=UTF-8`,
    '',
    input.content,
    `--${boundary}--`,
  ].join('\r\n');

  const res = await workspaceFetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,modifiedTime,webViewLink,size',
    {
      method: 'POST',
      headers: {
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body,
    },
    'Google Drive'
  );
  return (await res.json()) as WorkspaceDriveFile;
}

export async function deleteGoogleDriveFile(fileId: string): Promise<void> {
  await workspaceFetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`,
    { method: 'DELETE' },
    'Google Drive'
  );
}

export function formatDriveMimeLabel(mimeType: string): string {
  switch (mimeType) {
    case 'application/vnd.google-apps.spreadsheet':
      return 'Google Sheet';
    case 'application/vnd.google-apps.document':
      return 'Google Doc';
    case 'application/vnd.google-apps.presentation':
      return 'Google Slides';
    case 'application/vnd.google-apps.folder':
      return 'Folder';
    case 'application/pdf':
      return 'PDF';
    case 'text/plain':
      return 'Text file';
    case 'text/csv':
      return 'CSV';
    case 'application/json':
      return 'JSON';
    default:
      if (mimeType.startsWith('image/')) return 'Image';
      return 'File';
  }
}

// ---------------------------------------------------------------------------
// Google Docs API (documents + drive.file scopes)
// ---------------------------------------------------------------------------

export interface GoogleDocSummary {
  documentId: string;
  title: string;
  documentUrl: string;
}

export async function listAppDocs(
  maxResults = 12
): Promise<WorkspaceDriveFile[]> {
  const q = encodeURIComponent(
    "mimeType='application/vnd.google-apps.document' and trashed=false"
  );
  const fields = encodeURIComponent(
    'files(id,name,mimeType,modifiedTime,webViewLink)'
  );
  const res = await workspaceFetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&pageSize=${Math.min(
      Math.max(maxResults, 1),
      50
    )}&orderBy=modifiedTime%20desc&fields=${fields}`,
    {},
    'Google Docs'
  );
  const data = (await res.json()) as { files?: WorkspaceDriveFile[] };
  return Array.isArray(data.files) ? data.files : [];
}

export async function createGoogleDoc(
  title: string,
  initialText?: string
): Promise<GoogleDocSummary> {
  const cleanTitle = title.trim() || 'Untitled Document';
  const res = await workspaceFetch(
    'https://docs.googleapis.com/v1/documents',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: cleanTitle }),
    },
    'Google Docs'
  );
  const data = (await res.json()) as {
    documentId: string;
    title?: string;
  };
  if (initialText && initialText.trim() && data.documentId) {
    await appendGoogleDocText(data.documentId, initialText.trim());
  }
  return {
    documentId: data.documentId,
    title: data.title || cleanTitle,
    documentUrl: `https://docs.google.com/document/d/${data.documentId}/edit`,
  };
}

export async function appendGoogleDocText(
  documentId: string,
  text: string
): Promise<{ documentId: string }> {
  const docRes = await workspaceFetch(
    `https://docs.googleapis.com/v1/documents/${encodeURIComponent(
      documentId
    )}?fields=body.content.endIndex`,
    {},
    'Google Docs'
  );
  const docData = (await docRes.json()) as {
    body?: { content?: Array<{ endIndex?: number }> };
  };
  const contentArr = docData.body?.content || [];
  const lastEnd = contentArr[contentArr.length - 1]?.endIndex ?? 2;
  const insertIndex = Math.max(1, lastEnd - 1);

  await workspaceFetch(
    `https://docs.googleapis.com/v1/documents/${encodeURIComponent(
      documentId
    )}:batchUpdate`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requests: [
          {
            insertText: {
              location: { index: insertIndex },
              text: `${insertIndex > 1 ? '\n' : ''}${text}`,
            },
          },
        ],
      }),
    },
    'Google Docs'
  );
  return { documentId };
}

// ---------------------------------------------------------------------------
// Google Slides API (presentations + drive.file scopes)
// ---------------------------------------------------------------------------

export interface GooglePresentationSummary {
  presentationId: string;
  title: string;
  presentationUrl: string;
  slideCount: number;
}

export async function listAppPresentations(
  maxResults = 12
): Promise<WorkspaceDriveFile[]> {
  const q = encodeURIComponent(
    "mimeType='application/vnd.google-apps.presentation' and trashed=false"
  );
  const fields = encodeURIComponent(
    'files(id,name,mimeType,modifiedTime,webViewLink)'
  );
  const res = await workspaceFetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&pageSize=${Math.min(
      Math.max(maxResults, 1),
      50
    )}&orderBy=modifiedTime%20desc&fields=${fields}`,
    {},
    'Google Slides'
  );
  const data = (await res.json()) as { files?: WorkspaceDriveFile[] };
  return Array.isArray(data.files) ? data.files : [];
}

export async function createGooglePresentation(
  title: string
): Promise<GooglePresentationSummary> {
  const cleanTitle = title.trim() || 'Untitled Presentation';
  const res = await workspaceFetch(
    'https://slides.googleapis.com/v1/presentations',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: cleanTitle }),
    },
    'Google Slides'
  );
  const data = (await res.json()) as {
    presentationId: string;
    title?: string;
    slides?: Array<{ objectId?: string }>;
  };
  return {
    presentationId: data.presentationId,
    title: data.title || cleanTitle,
    presentationUrl: `https://docs.google.com/presentation/d/${data.presentationId}/edit`,
    slideCount: Array.isArray(data.slides) ? data.slides.length : 1,
  };
}

export async function addGoogleSlideWithText(
  presentationId: string,
  slideTitle: string,
  slideBody?: string
): Promise<{ presentationId: string; slideId: string }> {
  const slideId = `web2js_slide_${Date.now().toString(36)}`;
  const titleId = `web2js_title_${Date.now().toString(36)}`;
  const bodyId = `web2js_body_${Date.now().toString(36)}`;

  const requests: Array<Record<string, unknown>> = [
    {
      createSlide: {
        objectId: slideId,
        slideLayoutReference: { predefinedLayout: 'TITLE_AND_BODY' },
        placeholderIdMappings: [
          {
            layoutPlaceholder: { type: 'TITLE', index: 0 },
            objectId: titleId,
          },
          {
            layoutPlaceholder: { type: 'BODY', index: 0 },
            objectId: bodyId,
          },
        ],
      },
    },
    {
      insertText: {
        objectId: titleId,
        text: slideTitle.trim() || 'New Slide',
      },
    },
  ];

  if (slideBody && slideBody.trim()) {
    requests.push({
      insertText: {
        objectId: bodyId,
        text: slideBody.trim(),
      },
    });
  }

  await workspaceFetch(
    `https://slides.googleapis.com/v1/presentations/${encodeURIComponent(
      presentationId
    )}:batchUpdate`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requests }),
    },
    'Google Slides'
  );
  return { presentationId, slideId };
}
