import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import {
  db,
  handleFirestoreError,
  OperationType,
} from './firebase.ts';
import {
  HARDCODED_MODEL_ID,
  type AnalyticsDay,
  type SiteBlock,
  type UserProfile,
  type WebsiteDocument,
} from '../types.ts';
import {
  clampString,
  FIELD_LIMITS,
  getTodayDayKey,
  isValidSlug,
  normalizeDomain,
} from './validation.ts';

function sanitizeBlocksForFirestore(blocks: SiteBlock[]): SiteBlock[] {
  return blocks.slice(0, FIELD_LIMITS.blocksMax).map((block) => ({
    id: clampString(block.id, 64),
    type: block.type,
    label: clampString(block.label || '', 60),
    heading: clampString(block.heading || '', 140),
    subheading: clampString(block.subheading || '', 420),
    ...(block.ctaLabel ? { ctaLabel: clampString(block.ctaLabel, 48) } : {}),
    ...(block.ctaUrl ? { ctaUrl: clampString(block.ctaUrl, 200) } : {}),
    ...(block.secondaryCtaLabel
      ? { secondaryCtaLabel: clampString(block.secondaryCtaLabel, 48) }
      : {}),
    ...(block.secondaryCtaUrl
      ? { secondaryCtaUrl: clampString(block.secondaryCtaUrl, 200) }
      : {}),
    ...(block.align ? { align: block.align } : {}),
    ...(block.imageUrl ? { imageUrl: clampString(block.imageUrl, 500) } : {}),
    ...(block.customHtml ? { customHtml: clampString(block.customHtml, 8000) } : {}),
    ...(block.items
      ? {
          items: block.items.slice(0, 8).map((item) => ({
            id: clampString(item.id, 64),
            title: clampString(item.title || '', 120),
            description: clampString(item.description || '', 320),
            ...(item.meta ? { meta: clampString(item.meta, 80) } : {}),
            ...(item.price ? { price: clampString(item.price, 32) } : {}),
            ...(item.badge ? { badge: clampString(item.badge, 32) } : {}),
            ...(item.linkUrl ? { linkUrl: clampString(item.linkUrl, 200) } : {}),
            ...(item.imageUrl ? { imageUrl: clampString(item.imageUrl, 500) } : {}),
            ...(item.features
              ? { features: item.features.slice(0, 8).map((f) => clampString(f, 120)) }
              : {}),
          })),
        }
      : {}),
  }));
}

export async function ensureUserProfile(user: User): Promise<UserProfile> {
  const path = `users/${user.uid}`;
  try {
    const ref = doc(db, 'users', user.uid);
    const snap = await getDoc(ref);
    const displayName = clampString(
      user.displayName || user.email?.split('@')[0] || 'Creator',
      FIELD_LIMITS.displayNameMax
    );
    const email = clampString(user.email || '', FIELD_LIMITS.emailMax);
    const photoURL = clampString(user.photoURL || '', FIELD_LIMITS.photoUrlMax);

    if (!snap.exists()) {
      await setDoc(ref, {
        uid: user.uid,
        displayName,
        email,
        photoURL,
        plan: 'free',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return { uid: user.uid, displayName, email, photoURL, plan: 'free' };
    }

    const existing = snap.data() as UserProfile;
    return {
      uid: user.uid,
      displayName: existing.displayName || displayName,
      email: existing.email || email,
      photoURL: existing.photoURL || photoURL,
      plan: existing.plan || 'free',
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function fetchUserSites(uid: string): Promise<WebsiteDocument[]> {
  const path = 'sites';
  try {
    const q = query(collection(db, 'sites'), where('ownerId', '==', uid), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as WebsiteDocument);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function checkSubdomainAvailable(
  slug: string,
  currentSiteId?: string
): Promise<boolean> {
  const normalized = slug.trim().toLowerCase();
  if (!isValidSlug(normalized)) return false;
  const path = `subdomains/${normalized}`;
  try {
    const snap = await getDoc(doc(db, 'subdomains', normalized));
    if (!snap.exists()) return true;
    const data = snap.data();
    return Boolean(currentSiteId && data.siteId === currentSiteId);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function reserveSubdomain(
  slug: string,
  siteId: string,
  ownerId: string
): Promise<void> {
  const normalized = slug.trim().toLowerCase();
  const path = `subdomains/${normalized}`;
  try {
    const ref = doc(db, 'subdomains', normalized);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        slug: normalized,
        siteId,
        ownerId,
        createdAt: serverTimestamp(),
      });
    } else if (snap.data().ownerId === ownerId) {
      await updateDoc(ref, { siteId });
    } else {
      throw new Error(`Subdomain "${normalized}.web2js.com" is already claimed.`);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function saveNewSite(site: WebsiteDocument): Promise<void> {
  const path = `sites/${site.id}`;
  const cleanBlocks = sanitizeBlocksForFirestore(site.blocks);
  try {
    await setDoc(doc(db, 'sites', site.id), {
      id: clampString(site.id, FIELD_LIMITS.idMax),
      ownerId: clampString(site.ownerId, FIELD_LIMITS.idMax),
      name: clampString(site.name || 'Untitled Site', FIELD_LIMITS.siteNameMax),
      slug: site.slug,
      description: clampString(site.description || '', FIELD_LIMITS.descriptionMax),
      modelPreset: HARDCODED_MODEL_ID,
      themeAccent: site.themeAccent,
      darkTheme: site.darkTheme,
      status: site.status,
      ...(site.visibility ? { visibility: site.visibility } : { visibility: 'public' }),
      ...(typeof site.folder === 'string' ? { folder: clampString(site.folder.trim(), 40) } : {}),
      customDomain: clampString(
        site.customDomain ? normalizeDomain(site.customDomain) : '',
        FIELD_LIMITS.customDomainMax
      ),
      domainVerified: site.domainVerified,
      cloudflareProxied: site.cloudflareProxied,
      blocksCount: cleanBlocks.length,
      blocks: cleanBlocks,
      htmlCode: clampString(site.htmlCode, FIELD_LIMITS.htmlCodeMax),
      cssCode: clampString(site.cssCode, FIELD_LIMITS.cssCodeMax),
      jsCode: clampString(site.jsCode, FIELD_LIMITS.jsCodeMax),
      viewsCount: Math.max(0, Math.floor(site.viewsCount || 0)),
      uniqueVisitors: Math.max(0, Math.floor(site.uniqueVisitors || 0)),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      ...(site.status === 'published' ? { publishedAt: serverTimestamp() } : {}),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateSiteContent(site: WebsiteDocument): Promise<void> {
  const path = `sites/${site.id}`;
  const cleanBlocks = sanitizeBlocksForFirestore(site.blocks);
  try {
    await updateDoc(doc(db, 'sites', site.id), {
      name: clampString(site.name || 'Untitled Site', FIELD_LIMITS.siteNameMax),
      slug: site.slug,
      description: clampString(site.description || '', FIELD_LIMITS.descriptionMax),
      themeAccent: site.themeAccent,
      darkTheme: site.darkTheme,
      blocksCount: cleanBlocks.length,
      blocks: cleanBlocks,
      htmlCode: clampString(site.htmlCode, FIELD_LIMITS.htmlCodeMax),
      cssCode: clampString(site.cssCode, FIELD_LIMITS.cssCodeMax),
      jsCode: clampString(site.jsCode, FIELD_LIMITS.jsCodeMax),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateSitePublishState(
  site: WebsiteDocument,
  status: 'draft' | 'published',
  visibility?: 'public' | 'unlisted'
): Promise<void> {
  const path = `sites/${site.id}`;
  try {
    await updateDoc(doc(db, 'sites', site.id), {
      status,
      visibility: visibility ?? site.visibility ?? 'public',
      slug: site.slug,
      htmlCode: clampString(site.htmlCode, FIELD_LIMITS.htmlCodeMax),
      cssCode: clampString(site.cssCode, FIELD_LIMITS.cssCodeMax),
      jsCode: clampString(site.jsCode, FIELD_LIMITS.jsCodeMax),
      publishedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateSiteOrganization(
  siteId: string,
  payload: { name?: string; folder?: string }
): Promise<void> {
  const path = `sites/${siteId}`;
  try {
    await updateDoc(doc(db, 'sites', siteId), {
      ...(typeof payload.name === 'string'
        ? { name: clampString(payload.name.trim() || 'Untitled Site', FIELD_LIMITS.siteNameMax) }
        : {}),
      ...(typeof payload.folder === 'string'
        ? { folder: clampString(payload.folder.trim(), 40) }
        : {}),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateSiteDomainSettings(
  siteId: string,
  payload: {
    slug: string;
    customDomain: string;
    domainVerified: boolean;
    cloudflareProxied: boolean;
  }
): Promise<void> {
  const path = `sites/${siteId}`;
  try {
    await updateDoc(doc(db, 'sites', siteId), {
      slug: payload.slug,
      customDomain: clampString(
        payload.customDomain ? normalizeDomain(payload.customDomain) : '',
        FIELD_LIMITS.customDomainMax
      ),
      domainVerified: payload.domainVerified,
      cloudflareProxied: payload.cloudflareProxied,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteSiteRecord(siteId: string, slug: string): Promise<void> {
  const path = `sites/${siteId}`;
  try {
    await deleteDoc(doc(db, 'sites', siteId));
    if (slug && isValidSlug(slug)) {
      await deleteDoc(doc(db, 'subdomains', slug)).catch(() => undefined);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function fetchSiteAnalytics(
  siteId: string,
  ownerId: string
): Promise<AnalyticsDay[]> {
  const path = `sites/${siteId}/analytics`;
  try {
    const q = query(
      collection(db, 'sites', siteId, 'analytics'),
      where('ownerId', '==', ownerId),
      limit(90)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => d.data() as AnalyticsDay)
      .sort((a, b) => a.dayKey.localeCompare(b.dayKey));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function syncLiveStatsToFirestore(
  siteId: string,
  ownerId: string,
  stats: {
    views: number;
    visitors: number;
    desktopViews: number;
    mobileViews: number;
    tabletViews: number;
    directHits: number;
    organicHits: number;
    socialHits: number;
    referralHits: number;
  }
): Promise<void> {
  const dayKey = getTodayDayKey();
  const path = `sites/${siteId}/analytics/${dayKey}`;
  try {
    await setDoc(doc(db, 'sites', siteId, 'analytics', dayKey), {
      dayKey,
      siteId,
      ownerId,
      views: Math.max(0, Math.floor(stats.views)),
      visitors: Math.max(0, Math.floor(stats.visitors)),
      desktopViews: Math.max(0, Math.floor(stats.desktopViews)),
      mobileViews: Math.max(0, Math.floor(stats.mobileViews)),
      tabletViews: Math.max(0, Math.floor(stats.tabletViews)),
      directHits: Math.max(0, Math.floor(stats.directHits)),
      organicHits: Math.max(0, Math.floor(stats.organicHits)),
      socialHits: Math.max(0, Math.floor(stats.socialHits)),
      referralHits: Math.max(0, Math.floor(stats.referralHits)),
      avgDurationSec: 0,
      updatedAt: serverTimestamp(),
    });
    await updateDoc(doc(db, 'sites', siteId), {
      viewsCount: Math.max(0, Math.floor(stats.views)),
      uniqueVisitors: Math.max(0, Math.floor(stats.visitors)),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}
