export interface DesignSystemTokens {
  palette: {
    bg: string;
    surface: string;
    surfaceAlt?: string;
    text: string;
    muted: string;
    accent: string;
    accentHover?: string;
    accentText: string;
    border: string;
    navBg?: string;
    navText?: string;
    navActiveBg?: string;
    navActiveText?: string;
  };
  displayFont: string;
  bodyFont: string;
  mood: string;
  radius: string;
  headerStyle: string;
}

export interface PlannedPage {
  id: string;
  label: string;
  purpose: string;
  sections: string[];
  photoTopics: string[];
  navVisible?: boolean;
  requiresAuth?: boolean;
  isDashboard?: boolean;
}

export interface BackendCollectionSpec {
  name: string;
  description: string;
  fields: Array<{ name: string; type: string; required?: boolean }>;
}

export interface BackendEndpointSpec {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  purpose: string;
  authRequired?: boolean;
}

export interface BackendSpec {
  needed: boolean;
  summary: string;
  features: {
    auth: boolean;
    contactForm: boolean;
    ecommerce: boolean;
    inventory: boolean;
    cms: boolean;
    analytics: boolean;
    storage: boolean;
    integrations: string[];
  };
  collections: BackendCollectionSpec[];
  endpoints: BackendEndpointSpec[];
  schemaJson?: string;
  apiBlueprintJs?: string;
}

export interface WebsitePlan {
  name: string;
  tagline: string;
  description: string;
  archetype:
    | 'business'
    | 'landing'
    | 'portfolio'
    | 'dashboard'
    | 'ecommerce'
    | 'blog'
    | 'webapp'
    | 'mobile';
  audience: string;
  themeAccent: 'cyan' | 'violet' | 'magenta' | 'lime' | 'amber';
  darkTheme: boolean;
  designSystem: DesignSystemTokens;
  pages: PlannedPage[];
  sharedComponents: string[];
  backend: BackendSpec;
  reply: string;
  highlights: string[];
}

export interface ValidationCheck {
  id: string;
  label: string;
  ok: boolean;
  detail: string;
  severity: 'error' | 'warn';
}

export interface ValidationReport {
  passed: boolean;
  score: number;
  checkedAt: string;
  checks: ValidationCheck[];
  autoRepaired: string[];
}

export interface ProjectModules {
  head: string;
  css: string;
  shellJsx: string;
  pages: Record<string, string>;
}

export interface ProjectManifest {
  version: 2;
  engine: 'modular-react';
  plan: WebsitePlan;
  validation: ValidationReport;
  pageIds: string[];
  hasBackendFiles: boolean;
  updatedAt: string;
}

export const MANIFEST_SCRIPT_ID = 'web2js-project-manifest';

export function extractProjectManifest(htmlCode: string): ProjectManifest | null {
  if (!htmlCode) return null;
  const re = new RegExp(
    `<script[^>]*id=["']${MANIFEST_SCRIPT_ID}["'][^>]*>([\\s\\S]*?)<\\/script>`,
    'i'
  );
  const match = htmlCode.match(re);
  if (!match) return null;
  try {
    const parsed = JSON.parse(match[1].trim()) as ProjectManifest;
    if (parsed && parsed.version === 2 && parsed.plan && Array.isArray(parsed.plan.pages)) {
      return parsed;
    }
  } catch {
    return null;
  }
  return null;
}

export function embedProjectManifest(htmlCode: string, manifest: ProjectManifest): string {
  const safeJson = JSON.stringify(manifest).replace(/<\/script/gi, '<\\/script');
  const tag = `  <script type="application/json" id="${MANIFEST_SCRIPT_ID}">${safeJson}</script>`;
  const existingRe = new RegExp(
    `\\s*<script[^>]*id=["']${MANIFEST_SCRIPT_ID}["'][^>]*>[\\s\\S]*?<\\/script>`,
    'i'
  );
  if (existingRe.test(htmlCode)) {
    return htmlCode.replace(existingRe, `\n${tag}`);
  }
  if (htmlCode.includes('</body>')) {
    return htmlCode.replace('</body>', `${tag}\n</body>`);
  }
  return `${htmlCode}\n${tag}`;
}

export function saveProjectModulesLocal(siteId: string, modules: ProjectModules): void {
  if (typeof window === 'undefined' || !siteId) return;
  try {
    window.localStorage.setItem(`web2js_modules_${siteId}`, JSON.stringify(modules));
  } catch {
    // Storage full or unavailable
  }
}

export function loadProjectModulesLocal(siteId: string): ProjectModules | null {
  if (typeof window === 'undefined' || !siteId) return null;
  try {
    const raw = window.localStorage.getItem(`web2js_modules_${siteId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ProjectModules;
    if (parsed && typeof parsed.shellJsx === 'string' && parsed.pages && typeof parsed.pages === 'object') {
      return parsed;
    }
  } catch {
    return null;
  }
  return null;
}
