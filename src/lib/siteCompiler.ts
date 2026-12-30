import {
  BASE_HOST_DOMAIN,
  EDGE_CNAME_TARGET,
  NEON_ACCENTS,
  type NeonAccentId,
  type SiteBlock,
} from '../types.ts';
import { sanitizeUrl } from './validation.ts';
import { injectSiteIntegrations, loadSiteIntegrations } from './siteIntegrations.ts';

function canonicalIdForBlock(type: SiteBlock['type']): string {
  switch (type) {
    case 'hero':
      return 'top';
    case 'gallery':
      return 'showcase';
    default:
      return type;
  }
}

function resolveAnchorHref(rawUrl: string | undefined, availableIds: Set<string>): string {
  const safe = sanitizeUrl(rawUrl || '#contact');
  if (!safe.startsWith('#')) return safe;
  const slug = safe.slice(1).toLowerCase().trim();
  if (!slug) return availableIds.has('top') ? '#top' : '#';
  if (availableIds.has(slug)) return `#${slug}`;

  const aliasGroups: Array<[RegExp, string[]]> = [
    [/^(home|hero|intro|start|top|welcome)$/, ['top', 'hero']],
    [/^(stat|stats|metrics|numbers|impact|results)$/, ['stats', 'features']],
    [/^(feature|features|service|services|menu|offering|offerings|about|story|work|benefits|solutions|capabilities)$/, ['features', 'showcase', 'stats']],
    [/^(gallery|showcase|portfolio|projects|photos|examples|demo|product|products|catalog|shop)$/, ['showcase', 'features']],
    [/^(price|pricing|plan|plans|packages|membership|rates)$/, ['pricing', 'features']],
    [/^(testimonial|testimonials|review|reviews|customers|feedback|quotes)$/, ['testimonials', 'features']],
    [/^(faq|faqs|questions|help|support)$/, ['faq', 'contact']],
    [/^(contact|book|booking|reserve|get-started|signup|sign-up|join|inquiry|hello|footer)$/, ['contact', 'cta', 'footer']],
    [/^(cta|start-now|try)$/, ['cta', 'contact']],
  ];

  for (const [pattern, candidates] of aliasGroups) {
    if (pattern.test(slug)) {
      const match = candidates.find((id) => availableIds.has(id));
      if (match) return `#${match}`;
    }
  }

  return availableIds.has('contact') ? '#contact' : availableIds.has('top') ? '#top' : '#';
}

export function escapeHtml(input: string | undefined | null): string {
  if (!input) return '';
  return String(input)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderBlockHtml(
  block: SiteBlock,
  siteName: string,
  availableIds: Set<string>
): string {
  switch (block.type) {
    case 'navbar': {
      const links = (block.items ?? [])
        .map(
          (item) =>
            `<a class="nav-link" href="${escapeHtml(resolveAnchorHref(item.linkUrl, availableIds))}">${escapeHtml(item.title)}</a>`
        )
        .join('\n          ');
      return `  <header class="site-header">
    <div class="container header-inner">
      <a class="brand" href="#top">${escapeHtml(block.heading || siteName)}</a>
      <nav class="nav-menu" id="nav-menu" aria-label="Primary navigation">
        ${links}
      </nav>
      <div class="header-actions">
        ${
          block.ctaLabel
            ? `<a class="btn btn-primary btn-sm" href="${escapeHtml(resolveAnchorHref(block.ctaUrl, availableIds))}">${escapeHtml(block.ctaLabel)}</a>`
            : ''
        }
        <button class="menu-toggle" id="menu-toggle" type="button" aria-label="Toggle navigation menu" aria-expanded="false">
          <span></span><span></span><span></span>
        </button>
      </div>
    </div>
  </header>`;
    }

    case 'hero': {
      const isCenter = block.align === 'center';
      const hasImage = Boolean(block.imageUrl);
      const safeImg = block.imageUrl ? sanitizeUrl(block.imageUrl) : '';
      return `  <section id="top" class="section hero ${isCenter || !hasImage ? 'hero-center' : 'hero-split'}">
    <div class="container hero-grid">
      <div class="hero-copy">
        ${block.label ? `<p class="eyebrow">${escapeHtml(block.label)}</p>` : ''}
        <h1 class="hero-title">${escapeHtml(block.heading)}</h1>
        <p class="hero-subtitle">${escapeHtml(block.subheading)}</p>
        <div class="hero-actions">
          ${
            block.ctaLabel
              ? `<a class="btn btn-primary" href="${escapeHtml(resolveAnchorHref(block.ctaUrl, availableIds))}">${escapeHtml(block.ctaLabel)}</a>`
              : ''
          }
          ${
            block.secondaryCtaLabel
              ? `<a class="btn btn-ghost" href="${escapeHtml(resolveAnchorHref(block.secondaryCtaUrl, availableIds))}">${escapeHtml(block.secondaryCtaLabel)}</a>`
              : ''
          }
        </div>
      </div>
      ${
        hasImage && !isCenter
          ? `<div class="hero-media">
        <img src="${escapeHtml(safeImg)}" alt="${escapeHtml(block.heading)}" loading="eager" />
      </div>`
          : ''
      }
    </div>
  </section>`;
    }

    case 'stats': {
      const stats = (block.items ?? [])
        .map(
          (item) => `      <div class="stat-item">
        <div class="stat-value">${escapeHtml(item.title)}</div>
        <div class="stat-label">${escapeHtml(item.description)}</div>
      </div>`
        )
        .join('\n');
      return `  <section id="stats" class="section stats-band">
    <div class="container">
      ${block.heading ? `<h2 class="sr-only">${escapeHtml(block.heading)}</h2>` : ''}
      <div class="stats-grid">
${stats}
      </div>
    </div>
  </section>`;
    }

    case 'features': {
      const cards = (block.items ?? [])
        .map(
          (item, idx) => `      <article class="card feature-card">
        <span class="card-index">0${idx + 1}.</span>
        <h3>${escapeHtml(item.title)}</h3>
        <p>${escapeHtml(item.description)}</p>
      </article>`
        )
        .join('\n');
      return `  <section id="features" class="section">
    <div class="container">
      <div class="section-head ${block.align === 'center' ? 'text-center' : ''}">
        <h2>${escapeHtml(block.heading)}</h2>
        ${block.subheading ? `<p>${escapeHtml(block.subheading)}</p>` : ''}
      </div>
      <div class="grid-3">
${cards}
      </div>
    </div>
  </section>`;
    }

    case 'gallery': {
      const items = (block.items ?? [])
        .map(
          (item) => `      <figure class="gallery-card">
        ${
          item.imageUrl
            ? `<div class="gallery-media"><img src="${escapeHtml(sanitizeUrl(item.imageUrl))}" alt="${escapeHtml(item.title)}" loading="lazy" /></div>`
            : `<div class="gallery-media gallery-placeholder"></div>`
        }
        <figcaption>
          <h3>${escapeHtml(item.title)}</h3>
          <p>${escapeHtml(item.description)}</p>
        </figcaption>
      </figure>`
        )
        .join('\n');
      return `  <section id="showcase" class="section">
    <div class="container">
      <div class="section-head">
        <h2>${escapeHtml(block.heading)}</h2>
        ${block.subheading ? `<p>${escapeHtml(block.subheading)}</p>` : ''}
      </div>
      <div class="grid-3">
${items}
      </div>
    </div>
  </section>`;
    }

    case 'pricing': {
      const plans = (block.items ?? [])
        .map((item, idx) => {
          const feats = (item.features ?? [])
            .map((f) => `          <li>${escapeHtml(f)}</li>`)
            .join('\n');
          return `      <article class="card pricing-card ${idx === 1 ? 'pricing-featured' : ''}">
        <div class="pricing-head">
          <h3>${escapeHtml(item.title)}</h3>
          <p>${escapeHtml(item.description)}</p>
        </div>
        <div class="pricing-price">${escapeHtml(item.price || '$29')}<span>${escapeHtml(item.meta || '/mo')}</span></div>
        <ul class="pricing-list">
${feats}
        </ul>
        <a class="btn ${idx === 1 ? 'btn-primary' : 'btn-ghost'} btn-block" href="${escapeHtml(resolveAnchorHref(item.linkUrl || '#contact', availableIds))}">Get Started</a>
      </article>`;
        })
        .join('\n');
      return `  <section id="pricing" class="section">
    <div class="container">
      <div class="section-head text-center">
        <h2>${escapeHtml(block.heading)}</h2>
        ${block.subheading ? `<p>${escapeHtml(block.subheading)}</p>` : ''}
      </div>
      <div class="grid-3">
${plans}
      </div>
    </div>
  </section>`;
    }

    case 'testimonials': {
      const quotes = (block.items ?? [])
        .map(
          (item) => `      <blockquote class="card quote-card">
        <p class="quote-text">"${escapeHtml(item.description)}"</p>
        <footer class="quote-author">
          <strong>${escapeHtml(item.title)}</strong>
          ${item.meta ? `<span>${escapeHtml(item.meta)}</span>` : ''}
        </footer>
      </blockquote>`
        )
        .join('\n');
      return `  <section id="testimonials" class="section">
    <div class="container">
      <div class="section-head">
        <h2>${escapeHtml(block.heading)}</h2>
        ${block.subheading ? `<p>${escapeHtml(block.subheading)}</p>` : ''}
      </div>
      <div class="grid-3">
${quotes}
      </div>
    </div>
  </section>`;
    }

    case 'faq': {
      const faqs = (block.items ?? [])
        .map(
          (item, idx) => `      <div class="faq-item">
        <button class="faq-trigger" type="button" aria-expanded="${idx === 0 ? 'true' : 'false'}">
          <span>${escapeHtml(item.title)}</span>
          <span class="faq-icon" aria-hidden="true">+</span>
        </button>
        <div class="faq-panel" ${idx === 0 ? '' : 'hidden'}>
          <p>${escapeHtml(item.description)}</p>
        </div>
      </div>`
        )
        .join('\n');
      return `  <section id="faq" class="section">
    <div class="container faq-wrap">
      <div class="section-head text-center">
        <h2>${escapeHtml(block.heading)}</h2>
        ${block.subheading ? `<p>${escapeHtml(block.subheading)}</p>` : ''}
      </div>
      <div class="faq-list">
${faqs}
      </div>
    </div>
  </section>`;
    }

    case 'contact': {
      return `  <section id="contact" class="section">
    <div class="container contact-wrap">
      <div class="contact-card">
        <div>
          <h2>${escapeHtml(block.heading)}</h2>
          <p>${escapeHtml(block.subheading)}</p>
        </div>
        <form class="contact-form" data-web2js-form>
          <div class="form-row">
            <label>Name
              <input type="text" name="name" placeholder="Alex Rivera" required />
            </label>
            <label>Email
              <input type="email" name="email" placeholder="alex@company.com" required />
            </label>
          </div>
          <label>Message
            <textarea name="message" rows="4" placeholder="Tell us about your project..." required></textarea>
          </label>
          <button class="btn btn-primary" type="submit">${escapeHtml(block.ctaLabel || 'Send Message')}</button>
          <p class="form-status" role="status" aria-live="polite" hidden></p>
        </form>
      </div>
    </div>
  </section>`;
    }

    case 'cta': {
      return `  <section id="cta" class="section">
    <div class="container">
      <div class="cta-banner">
        <div>
          <h2>${escapeHtml(block.heading)}</h2>
          <p>${escapeHtml(block.subheading)}</p>
        </div>
        ${
          block.ctaLabel
            ? `<a class="btn btn-primary" href="${escapeHtml(resolveAnchorHref(block.ctaUrl, availableIds))}">${escapeHtml(block.ctaLabel)}</a>`
            : ''
        }
      </div>
    </div>
  </section>`;
    }

    case 'footer': {
      const links = (block.items ?? [])
        .map(
          (item) =>
            `<a href="${escapeHtml(resolveAnchorHref(item.linkUrl, availableIds))}">${escapeHtml(item.title)}</a>`
        )
        .join('\n        ');
      return `  <footer id="footer" class="site-footer">
    <div class="container footer-inner">
      <div>
        <div class="brand">${escapeHtml(block.heading || siteName)}</div>
        <p class="footer-copy">${escapeHtml(block.subheading)}</p>
      </div>
      <div class="footer-links">
        ${links}
      </div>
    </div>
  </footer>`;
    }

    case 'custom_html': {
      return `  <section id="custom" class="section">
    <div class="container">
      ${block.customHtml ?? ''}
    </div>
  </section>`;
    }
  }
}

export function compileSiteFiles(options: {
  name: string;
  description: string;
  accentId: NeonAccentId;
  darkTheme: boolean;
  blocks: SiteBlock[];
}): { htmlCode: string; cssCode: string; jsCode: string } {
  const accent = NEON_ACCENTS[options.accentId] ?? NEON_ACCENTS.cyan;
  const isDark = options.darkTheme;

  const availableIds = new Set<string>(
    options.blocks
      .filter((b) => b.type !== 'navbar')
      .map((b) => canonicalIdForBlock(b.type))
  );

  const bodyMarkup = options.blocks
    .map((block) => renderBlockHtml(block, options.name, availableIds))
    .join('\n\n');

  const htmlCode = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(options.name)}</title>
  <meta name="description" content="${escapeHtml(options.description)}" />
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Outfit:wght@500;600;700;800&family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap" rel="stylesheet" />
  <link rel="stylesheet" href="./styles.css" />
</head>
<body>
${bodyMarkup}
  <script src="./app.js" defer></script>
</body>
</html>`;

  const cssCode = `:root {
  --bg: ${isDark ? '#070912' : '#F8F9FD'};
  --surface: ${isDark ? '#0F1322' : '#FFFFFF'};
  --surface-alt: ${isDark ? '#151A2E' : '#F1F3FA'};
  --text: ${isDark ? '#F1F5FF' : '#0F172A'};
  --muted: ${isDark ? '#9AA5C4' : '#475569'};
  --border: ${isDark ? 'rgba(255, 255, 255, 0.1)' : 'rgba(15, 23, 42, 0.1)'};
  --accent: ${accent.primary};
  --accent-2: ${accent.secondary};
  --accent-text: ${accent.textOnPrimary};
  --accent-glow: ${accent.glow};
  --radius: 14px;
}

*, *::before, *::after { box-sizing: border-box; }
html { scroll-behavior: smooth; }
body { margin: 0; font-family: "Plus Jakarta Sans", system-ui, -apple-system, sans-serif; background: var(--bg); color: var(--text); line-height: 1.6; }
h1, h2, h3, .brand { font-family: "Outfit", system-ui, sans-serif; letter-spacing: -0.025em; line-height: 1.12; margin: 0; }
a { color: inherit; text-decoration: none; }
img { max-width: 100%; display: block; }
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0, 0, 0, 0); }
.container { width: min(1160px, 100% - 40px); margin: 0 auto; }
.section, footer.site-footer { padding: 72px 0; scroll-margin-top: 84px; }
.site-header { position: sticky; top: 0; z-index: 40; background: ${isDark ? 'rgba(7, 9, 18, 0.86)' : 'rgba(248, 249, 253, 0.88)'}; backdrop-filter: blur(12px); border-bottom: 1px solid var(--border); }
.header-inner { display: flex; align-items: center; justify-content: space-between; gap: 24px; height: 68px; }
.brand { font-size: 1.2rem; font-weight: 700; white-space: nowrap; }
.nav-menu { display: flex; align-items: center; gap: 24px; }
.nav-link { font-size: 0.92rem; color: var(--muted); transition: color 180ms ease; white-space: nowrap; }
.nav-link:hover { color: var(--text); }
.header-actions { display: flex; align-items: center; gap: 12px; }
.menu-toggle { display: none; background: transparent; border: 1px solid var(--border); border-radius: 8px; padding: 8px; cursor: pointer; }
.menu-toggle span { display: block; width: 18px; height: 2px; background: var(--text); margin: 3px 0; }
.btn { display: inline-flex; align-items: center; justify-content: center; gap: 8px; padding: 12px 24px; border-radius: 10px; font-size: 0.94rem; font-weight: 600; border: 1px solid transparent; cursor: pointer; transition: transform 160ms ease, opacity 160ms ease, border-color 160ms ease; white-space: nowrap; }
.btn:hover { transform: translateY(-1px); }
.btn-sm { padding: 8px 16px; font-size: 0.85rem; }
.btn-block { width: 100%; }
.btn-primary { background: linear-gradient(100deg, var(--accent), var(--accent-2)); color: var(--accent-text); box-shadow: 0 12px 28px -12px var(--accent-glow); }
.btn-ghost { background: var(--surface); color: var(--text); border-color: var(--border); }
.hero { padding: 88px 0 72px; }
.hero-grid { display: grid; gap: 48px; align-items: center; }
.hero-split .hero-grid { grid-template-columns: 1.05fr 0.95fr; }
.hero-center .hero-copy { max-width: 760px; margin: 0 auto; text-align: center; }
.eyebrow { font-size: 0.82rem; font-weight: 600; color: var(--accent); margin: 0 0 16px; }
.hero-title { font-size: clamp(2.4rem, 5vw, 4rem); font-weight: 800; text-wrap: balance; }
.hero-subtitle { font-size: 1.08rem; color: var(--muted); max-width: 60ch; margin: 20px 0 0; }
.hero-center .hero-subtitle { margin-left: auto; margin-right: auto; }
.hero-actions { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 32px; }
.hero-center .hero-actions { justify-content: center; }
.hero-media { border-radius: var(--radius); overflow: hidden; border: 1px solid var(--border); aspect-ratio: 16 / 10; background: var(--surface); }
.hero-media img { width: 100%; height: 100%; object-fit: cover; }
.section-head { max-width: 680px; margin-bottom: 40px; }
.section-head.text-center { margin-left: auto; margin-right: auto; text-align: center; }
.section-head h2 { font-size: clamp(1.8rem, 3.2vw, 2.6rem); font-weight: 700; }
.section-head p { margin: 12px 0 0; color: var(--muted); }
.grid-3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 20px; }
.card { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); padding: 28px; }
.card-index { display: inline-block; font-size: 0.85rem; font-weight: 700; color: var(--accent); margin-bottom: 12px; }
.feature-card h3 { font-size: 1.2rem; margin-bottom: 10px; }
.feature-card p { margin: 0; color: var(--muted); font-size: 0.95rem; }
.stats-band { padding: 40px 0; border-top: 1px solid var(--border); border-bottom: 1px solid var(--border); background: var(--surface); }
.stats-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 24px; }
.stat-value { font-family: "Outfit", system-ui, sans-serif; font-size: clamp(1.75rem, 3vw, 2.4rem); font-weight: 800; color: var(--accent); font-variant-numeric: tabular-nums; }
.stat-label { color: var(--muted); font-size: 0.9rem; margin-top: 4px; }
.gallery-card { margin: 0; background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); overflow: hidden; }
.gallery-media { aspect-ratio: 4 / 3; background: linear-gradient(135deg, var(--surface-alt), var(--accent-glow)); overflow: hidden; }
.gallery-media img { width: 100%; height: 100%; object-fit: cover; }
.gallery-card figcaption { padding: 20px; }
.gallery-card h3 { font-size: 1.1rem; margin-bottom: 6px; }
.gallery-card p { margin: 0; font-size: 0.92rem; color: var(--muted); }
.pricing-featured { border-color: var(--accent); box-shadow: 0 24px 48px -28px var(--accent-glow); }
.pricing-head h3 { font-size: 1.25rem; }
.pricing-head p { color: var(--muted); font-size: 0.9rem; margin: 6px 0 0; }
.pricing-price { font-family: "Outfit", system-ui, sans-serif; font-size: 2.5rem; font-weight: 800; margin: 24px 0 20px; font-variant-numeric: tabular-nums; }
.pricing-price span { font-size: 0.95rem; color: var(--muted); font-weight: 500; margin-left: 4px; }
.pricing-list { list-style: none; padding: 0; margin: 0 0 24px; display: grid; gap: 10px; color: var(--muted); font-size: 0.93rem; }
.pricing-list li::before { content: "✓ "; color: var(--accent); font-weight: 700; }
.quote-card { margin: 0; display: flex; flex-direction: column; justify-content: space-between; gap: 20px; }
.quote-text { margin: 0; font-size: 0.98rem; }
.quote-author { display: grid; gap: 2px; font-size: 0.88rem; }
.quote-author span { color: var(--muted); }
.faq-wrap { max-width: 760px; }
.faq-list { border-top: 1px solid var(--border); }
.faq-item { border-bottom: 1px solid var(--border); }
.faq-trigger { width: 100%; background: transparent; border: 0; color: var(--text); font: inherit; font-weight: 600; padding: 20px 0; display: flex; align-items: center; justify-content: space-between; gap: 16px; text-align: left; cursor: pointer; }
.faq-panel p { margin: 0 0 20px; color: var(--muted); }
.contact-card { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); padding: 40px; display: grid; grid-template-columns: 0.9fr 1.1fr; gap: 40px; }
.contact-card p { color: var(--muted); margin: 12px 0 0; }
.contact-form { display: grid; gap: 16px; }
.form-row { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
label { display: grid; gap: 6px; font-size: 0.86rem; font-weight: 600; }
input, textarea { width: 100%; padding: 11px 14px; border-radius: 10px; border: 1px solid var(--border); background: var(--bg); color: var(--text); font: inherit; }
input:focus, textarea:focus { outline: 2px solid var(--accent); outline-offset: 1px; }
.form-status { margin: 0; font-size: 0.9rem; color: var(--accent); }
.cta-banner { background: linear-gradient(110deg, var(--surface), var(--surface-alt)); border: 1px solid var(--accent); border-radius: var(--radius); padding: 48px; display: flex; align-items: center; justify-content: space-between; gap: 32px; }
.cta-banner h2 { font-size: clamp(1.6rem, 2.8vw, 2.2rem); }
.cta-banner p { color: var(--muted); margin: 10px 0 0; }
.site-footer { border-top: 1px solid var(--border); padding: 40px 0; }
.footer-inner { display: flex; align-items: center; justify-content: space-between; gap: 24px; flex-wrap: wrap; }
.footer-copy { color: var(--muted); font-size: 0.88rem; margin: 6px 0 0; }
.footer-links { display: flex; gap: 20px; flex-wrap: wrap; font-size: 0.9rem; color: var(--muted); }
.footer-links a:hover { color: var(--text); }
@media (max-width: 900px) {
  .hero-split .hero-grid, .grid-3, .contact-card, .stats-grid { grid-template-columns: 1fr; }
  .stats-grid { grid-template-columns: repeat(2, 1fr); }
  .cta-banner { flex-direction: column; align-items: flex-start; }
  .form-row { grid-template-columns: 1fr; }
  .nav-menu { display: none; position: absolute; top: 68px; left: 0; right: 0; flex-direction: column; padding: 20px; background: var(--surface); border-bottom: 1px solid var(--border); }
  .nav-menu.is-open { display: flex; }
  .menu-toggle { display: block; }
}`;

  const jsCode = `document.addEventListener('DOMContentLoaded', () => {
  const toggle = document.getElementById('menu-toggle');
  const menu = document.getElementById('nav-menu');
  if (toggle && menu) {
    toggle.addEventListener('click', () => {
      const open = menu.classList.toggle('is-open');
      toggle.setAttribute('aria-expanded', String(open));
    });
  }
  document.querySelectorAll('.faq-trigger').forEach((btn) => {
    btn.addEventListener('click', () => {
      const expanded = btn.getAttribute('aria-expanded') === 'true';
      const panel = btn.nextElementSibling;
      btn.setAttribute('aria-expanded', String(!expanded));
      if (panel) panel.hidden = expanded;
      const icon = btn.querySelector('.faq-icon');
      if (icon) icon.textContent = expanded ? '+' : '−';
    });
  });
  document.querySelectorAll('[data-web2js-form]').forEach((form) => {
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const status = form.querySelector('.form-status');
      const formData = new FormData(form);
      const payload = {
        name: String(formData.get('name') || '').trim(),
        email: String(formData.get('email') || '').trim(),
        message: String(formData.get('message') || '').trim(),
      };
      try {
        const res = await fetch('/api/submissions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        if (status) {
          status.hidden = false;
          status.textContent = res.ok
            ? 'Thanks for reaching out! Your message was saved.'
            : 'Thanks for reaching out! Your message has been received.';
        }
      } catch {
        if (status) {
          status.hidden = false;
          status.textContent = 'Thanks for reaching out! Your message has been received.';
        }
      }
      form.reset();
    });
  });
});`;

  return { htmlCode, cssCode, jsCode };
}

function out_checkReactApp(htmlCode: string): boolean {
  return /data-react-app=["']true["']/i.test(htmlCode) || (/id=["']root["']/.test(htmlCode) && /react(?:-dom)?(?:\.production|\.development|@18)/i.test(htmlCode));
}

export function buildSingleFileHtml(
  htmlCode: string,
  cssCode: string,
  jsCode: string,
  siteSlug?: string
): string {
  const isReactApp = out_checkReactApp(htmlCode);
  const safeSiteSlug = (siteSlug || '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 48);
  const dbBridgeScript = `
(function() {
  if (window.web2jsDB) return;
  var SLUG = ${JSON.stringify(safeSiteSlug)};
  window.__WEB2JS_SITE_SLUG__ = SLUG;
  var pending = {};
  var seq = 0;

  window.addEventListener('message', function(e) {
    var d = e && e.data;
    if (!d || d.type !== 'WEB2JS_DB_RESPONSE' || !d.requestId) return;
    var entry = pending[d.requestId];
    if (!entry) return;
    delete pending[d.requestId];
    clearTimeout(entry.timer);
    if (d.ok) entry.resolve(d.data);
    else entry.reject(new Error(d.error || 'Request failed'));
  });

  var memStore = {};

  function lsKey(col) {
    return 'web2js_db_' + (SLUG || 'local') + '_' + String(col || 'items').toLowerCase().replace(/[^a-z0-9_-]/g, '');
  }

  function lsRead(col) {
    var key = lsKey(col);
    try {
      var raw = localStorage.getItem(key);
      if (raw !== null) {
        var parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          memStore[key] = parsed;
          return parsed.slice();
        }
      }
    } catch (e) {}
    return Array.isArray(memStore[key]) ? memStore[key].slice() : [];
  }

  function lsWrite(col, rows) {
    var key = lsKey(col);
    var safeRows = Array.isArray(rows) ? rows.slice(0, 120) : [];
    memStore[key] = safeRows;
    try {
      localStorage.setItem(key, JSON.stringify(safeRows));
    } catch (e) {}
  }

  function canUsePostMessageProxy() {
    try {
      if (!window.parent || window.parent === window) return false;
      var orig = window.location.origin;
      var proto = window.location.protocol;
      return orig === 'null' || !orig || proto === 'about:' || proto === 'blob:' || proto === 'data:';
    } catch (e) {
      return true;
    }
  }

  function sendProxy(payload) {
    return new Promise(function(resolve, reject) {
      var reqId = 'db_' + Date.now() + '_' + (++seq);
      var timer = setTimeout(function() {
        if (pending[reqId]) {
          delete pending[reqId];
          reject(new Error('Backend proxy timed out'));
        }
      }, 6000);
      pending[reqId] = { resolve: resolve, reject: reject, timer: timer };
      try {
        window.parent.postMessage(Object.assign({ type: 'WEB2JS_DB_REQUEST', requestId: reqId }, payload), '*');
      } catch (err) {
        clearTimeout(timer);
        delete pending[reqId];
        reject(err);
      }
    });
  }

  function cleanCol(col) {
    return String(col || '').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 32);
  }

  window.web2jsDB = {
    slug: SLUG,
    list: async function(collection) {
      var col = cleanCol(collection);
      if (!col) return [];
      if (SLUG && canUsePostMessageProxy()) {
        try {
          var res = await sendProxy({ op: 'list', collection: col });
          var items = Array.isArray(res && res.items) ? res.items : [];
          lsWrite(col, items);
          return items;
        } catch (e) {
          return lsRead(col);
        }
      }
      if (SLUG && window.location.origin !== 'null') {
        try {
          var r = await fetch('/api/sites/' + encodeURIComponent(SLUG) + '/data/' + encodeURIComponent(col), { cache: 'no-store' });
          if (r.ok) {
            var json = await r.json();
            var rows = Array.isArray(json && json.items) ? json.items : [];
            lsWrite(col, rows);
            return rows;
          }
        } catch (e) {}
      }
      return lsRead(col);
    },
    create: async function(collection, item) {
      var col = cleanCol(collection);
      if (!col) throw new Error('Invalid collection name');
      var body = item && typeof item === 'object' ? Object.assign({}, item) : { value: item };
      if (!body.id) body.id = col + '_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
      if (!body.createdAt) body.createdAt = new Date().toISOString();
      var localRows = lsRead(col);
      localRows.unshift(body);
      lsWrite(col, localRows);
      if (SLUG && canUsePostMessageProxy()) {
        try {
          var res = await sendProxy({ op: 'create', collection: col, payload: body });
          if (res && res.item) return res.item;
        } catch (e) {}
        return body;
      }
      if (SLUG && window.location.origin !== 'null') {
        try {
          var r = await fetch('/api/sites/' + encodeURIComponent(SLUG) + '/data/' + encodeURIComponent(col), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
          });
          if (r.ok) {
            var json = await r.json();
            if (json && json.item) return json.item;
          }
        } catch (e) {}
      }
      return body;
    },
    remove: async function(collection, id) {
      var col = cleanCol(collection);
      if (!col || !id) return false;
      var localRows = lsRead(col).filter(function(row) { return String(row && row.id) !== String(id); });
      lsWrite(col, localRows);
      if (SLUG && canUsePostMessageProxy()) {
        try {
          await sendProxy({ op: 'remove', collection: col, id: String(id) });
        } catch (e) {}
        return true;
      }
      if (SLUG && window.location.origin !== 'null') {
        try {
          await fetch('/api/sites/' + encodeURIComponent(SLUG) + '/data/' + encodeURIComponent(col) + '/' + encodeURIComponent(String(id)), {
            method: 'DELETE'
          });
        } catch (e) {}
      }
      return true;
    },
    submitForm: async function(formName, payload) {
      var name = String(formName || 'contact').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 24) || 'contact';
      var data = payload && typeof payload === 'object' ? payload : {};
      var localRows = lsRead('form_' + name);
      var entry = { id: 'sub_' + Date.now(), formName: name, payload: data, createdAt: new Date().toISOString() };
      localRows.unshift(entry);
      lsWrite('form_' + name, localRows);
      if (SLUG && canUsePostMessageProxy()) {
        try {
          var res = await sendProxy({ op: 'submitForm', formName: name, payload: data });
          if (res && res.id) return { ok: true, id: res.id };
        } catch (e) {}
        return { ok: true, id: entry.id };
      }
      if (SLUG && window.location.origin !== 'null') {
        try {
          var r = await fetch('/api/sites/' + encodeURIComponent(SLUG) + '/forms', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ formName: name, payload: data })
          });
          if (r.ok) {
            var json = await r.json();
            return { ok: true, id: (json && json.id) || entry.id };
          }
        } catch (e) {}
      }
      return { ok: true, id: entry.id };
    }
  };
})();
`;

  // Bulletproof responsive CSS baseline — keep minimal & non-intrusive for React Tailwind apps
  const safetyCss = isReactApp
    ? `
/* web2js mobile baseline */
*, *::before, *::after { box-sizing: border-box; }
html, body { max-width: 100%; overflow-x: hidden; }
img, video, svg { max-width: 100%; }
@media (max-width: 768px) {
  input, select, textarea { font-size: 16px !important; max-width: 100%; }
}
`
    : `
/* web2js responsive baseline */
*, *::before, *::after { box-sizing: border-box; }
html, body { max-width: 100%; overflow-x: hidden; }
img, video, svg { max-width: 100%; }
.hero, section.hero, [id="home"], [id="top"] { isolation: isolate; }
[data-page][hidden] { display: none !important; }
header a[aria-current="page"], nav a[aria-current="page"] { text-decoration: underline; text-underline-offset: 6px; text-decoration-thickness: 2px; font-weight: 600; }
@media (max-width: 768px) {
  input, select, textarea { font-size: 16px !important; max-width: 100%; }
  main > section:not(.hero):not([id="home"]):not([id="top"]):not(.flex-col):not([class*="grid"]):not([class*="flex"]) {
    display: block;
  }
  footer, footer > div, footer nav, footer ul {
    flex-wrap: wrap !important;
    max-width: 100% !important;
  }
  header nav ul.open, header nav ul.is-open, header nav ul.active,
  #nav-menu.open, #nav-menu.is-open, #nav-menu.active,
  .nav-menu.open, .nav-menu.is-open, .nav-menu.active {
    display: flex !important;
    flex-direction: column !important;
    position: absolute !important;
    top: 100% !important;
    left: 0 !important;
    right: 0 !important;
    width: 100% !important;
    padding: 16px 20px !important;
    gap: 12px !important;
    background: var(--surface, #ffffff) !important;
    color: var(--text, #111111) !important;
    border-top: 1px solid rgba(0, 0, 0, 0.08) !important;
    border-bottom: 1px solid rgba(0, 0, 0, 0.12) !important;
    box-shadow: 0 18px 36px rgba(0, 0, 0, 0.14) !important;
    z-index: 9999 !important;
    list-style: none !important;
    margin: 0 !important;
  }
  header nav ul.open a, header nav ul.is-open a, header nav ul.active a,
  #nav-menu.open a, #nav-menu.is-open a, #nav-menu.active a {
    display: block !important;
    padding: 8px 4px !important;
    font-size: 1rem !important;
    color: var(--text, #111111) !important;
  }
}
`;

  let out = htmlCode;
  const usesTailwindClasses = /class=["'][^"']*\b(?:md:|lg:|sm:|grid-cols-|space-y-|inset-0|backdrop-blur|object-cover|max-w-\w+)\b/i.test(
    out
  );
  if (usesTailwindClasses && !out.includes('cdn.tailwindcss.com') && out.includes('</head>')) {
    out = out.replace('</head>', '  <script src="https://cdn.tailwindcss.com"></script>\n</head>');
  }
  // Rescue hero background images accidentally pushed behind container backgrounds
  const patchedCss = cssCode.replace(/z-index\s*:\s*-1\b/gi, 'z-index: 0');
  const styleTag = `<style>\n${patchedCss}\n${safetyCss}\n</style>`;
  if (out.includes('<link rel="stylesheet" href="./styles.css" />')) {
    out = out.replace('<link rel="stylesheet" href="./styles.css" />', () => styleTag);
  } else if (out.includes("<link rel='stylesheet' href='./styles.css' />")) {
    out = out.replace("<link rel='stylesheet' href='./styles.css' />", () => styleTag);
  } else if (out.includes('</head>')) {
    out = out.replace('</head>', () => `${styleTag}\n</head>`);
  } else {
    out = `${styleTag}\n${out}`;
  }

  const runtimeShim = `
(function() {
  if (window.__web2jsRuntimeReady) return;
  window.__web2jsRuntimeReady = true;

  function showToast(msg) {
    var existing = document.getElementById('__web2js_toast');
    if (existing) existing.remove();
    var el = document.createElement('div');
    el.id = '__web2js_toast';
    el.textContent = String(msg || '');
    el.setAttribute('role', 'status');
    el.style.cssText = 'position:fixed;bottom:20px;left:50%;transform:translateX(-50%);background:#111;color:#fff;padding:10px 18px;border-radius:10px;font:600 13px system-ui,-apple-system,sans-serif;z-index:2147483647;max-width:calc(100vw - 32px);box-shadow:0 10px 30px rgba(0,0,0,0.28);text-align:center;';
    document.body.appendChild(el);
    setTimeout(function() { if (el.parentNode) el.remove(); }, 3200);
  }

  try { window.alert = function(msg) { showToast(msg); }; } catch (e) {}

  function findMenuForToggle(btn) {
    var controls = btn.getAttribute('aria-controls');
    if (controls) {
      var controlled = document.getElementById(controls);
      if (controlled) return controlled;
    }
    return (
      document.getElementById('nav-menu') ||
      document.getElementById('mobile-menu') ||
      document.querySelector('header nav ul, header .nav-menu, header .mobile-menu, header .nav-links')
    );
  }

  function isMenuVisible(menu) {
    if (!menu) return false;
    if (menu.classList.contains('hidden')) return false;
    if (menu.classList.contains('open') || menu.classList.contains('is-open') || menu.classList.contains('active')) return true;
    return window.getComputedStyle(menu).display !== 'none';
  }

  function closeMobileMenus() {
    document.querySelectorAll('#nav-menu, #mobile-menu, .nav-menu, .nav-links, .mobile-menu, header nav ul').forEach(function(m) {
      m.classList.remove('is-open', 'open', 'active');
      if (
        m.getAttribute('data-tw-mobile') === '1' ||
        (m.classList.contains('md:hidden') && window.innerWidth < 768) ||
        (m.id === 'mobile-menu' && window.innerWidth < 768)
      ) {
        m.classList.add('hidden');
      }
    });
    document.querySelectorAll('#menu-toggle, .menu-toggle, .hamburger, [data-menu-toggle]').forEach(function(btn) {
      btn.setAttribute('aria-expanded', 'false');
    });
  }

  // Fallback mobile menu toggle: only fires if the page's own click listener didn't already toggle it
  document.addEventListener('click', function(e) {
    var target = e.target;
    if (!(target instanceof Element)) return;
    var btn = target.closest('#menu-toggle, .menu-toggle, .hamburger, [data-menu-toggle], header button[aria-label*="menu" i], header button[aria-label*="navigation" i]');
    if (!btn) return;
    var menu = findMenuForToggle(btn);
    if (!menu) return;
    var header = btn.closest('header');
    if (header && window.getComputedStyle(header).position === 'static') {
      header.style.position = 'relative';
    }
    var wasVisible = isMenuVisible(menu);
    var hadOpenClass = menu.classList.contains('open') || menu.classList.contains('is-open') || menu.classList.contains('active');
    var hadHiddenClass = menu.classList.contains('hidden');
    setTimeout(function() {
      var nowVisible = isMenuVisible(menu);
      var nowHasOpen = menu.classList.contains('open') || menu.classList.contains('is-open') || menu.classList.contains('active');
      var nowHasHidden = menu.classList.contains('hidden');
      if (nowVisible === wasVisible && nowHasOpen === hadOpenClass && nowHasHidden === hadHiddenClass) {
        if (hadHiddenClass) {
          menu.setAttribute('data-tw-mobile', '1');
          menu.classList.remove('hidden');
          btn.setAttribute('aria-expanded', 'true');
        } else if (menu.getAttribute('data-tw-mobile') === '1') {
          menu.classList.add('hidden');
          btn.setAttribute('aria-expanded', 'false');
        } else {
          var nextOpen = !hadOpenClass;
          menu.classList.toggle('is-open', nextOpen);
          menu.classList.toggle('open', nextOpen);
          btn.setAttribute('aria-expanded', String(nextOpen));
        }
      }
    }, 0);
  }, false);

  var aliasMap = {
    home: ['home', 'top', 'hero', 'welcome'],
    about: ['about', 'story', 'mission', 'features'],
    menu: ['menu', 'products', 'shop', 'catalog', 'offerings', 'services'],
    products: ['products', 'menu', 'shop', 'catalog', 'showcase', 'gallery'],
    services: ['services', 'features', 'offerings', 'solutions'],
    gallery: ['gallery', 'showcase', 'portfolio', 'photos'],
    reviews: ['reviews', 'testimonials', 'quotes'],
    testimonials: ['testimonials', 'reviews', 'quotes'],
    pricing: ['pricing', 'plans', 'rates'],
    contact: ['contact', 'book', 'booking', 'order', 'reserve', 'footer']
  };

  function findSection(slug) {
    if (!slug || slug === 'top' || slug === 'home') {
      return document.getElementById(slug || 'home') || document.getElementById('top') || document.querySelector('main, section');
    }
    var exact = document.getElementById(slug);
    if (exact) return exact;
    var lower = slug.toLowerCase();
    var all = document.querySelectorAll('[id]');
    for (var i = 0; i < all.length; i++) {
      if (all[i].id.toLowerCase() === lower) return all[i];
    }
    var keys = aliasMap[lower] || [];
    for (var j = 0; j < keys.length; j++) {
      var cand = document.getElementById(keys[j]);
      if (cand) return cand;
    }
    var headings = document.querySelectorAll('section, article, footer, main > div');
    for (var k = 0; k < headings.length; k++) {
      var h = headings[k].querySelector('h1, h2, h3');
      if (h && h.textContent && h.textContent.toLowerCase().indexOf(lower) !== -1) return headings[k];
    }
    return null;
  }

  function updateActiveNavLinks(activeSlug) {
    document.querySelectorAll('header a, nav a, [data-page-link], [data-route]').forEach(function(link) {
      var raw = link.getAttribute('data-page-link') || link.getAttribute('data-route') || link.getAttribute('href') || '';
      var slug = raw.trim().replace(/^#/, '').replace(/^\\.\\//, '').replace(/^\\/+/, '').replace(/\\.html$/i, '').split(/[?#]/)[0].toLowerCase();
      if (!slug && raw === '#') slug = 'home';
      if (slug && slug === activeSlug) {
        link.setAttribute('aria-current', 'page');
        link.classList.add('is-active-nav');
      } else if (link.getAttribute('aria-current') === 'page' || link.classList.contains('is-active-nav')) {
        link.removeAttribute('aria-current');
        link.classList.remove('is-active-nav');
      }
    });
  }

  function switchMultiPage(slug, skipHash) {
    var pages = document.querySelectorAll('[data-page]');
    if (!pages.length) return false;
    var lower = (slug || 'home').toLowerCase().replace(/^#/, '').replace(/^\\/+|\\.html$/g, '') || 'home';
    var matchedKey = '';
    pages.forEach(function(p) {
      var key = (p.getAttribute('data-page') || '').toLowerCase();
      if (key === lower) matchedKey = key;
    });
    if (!matchedKey) {
      var aliasKeys = aliasMap[lower] || [];
      for (var i = 0; i < aliasKeys.length && !matchedKey; i++) {
        pages.forEach(function(p) {
          var key = (p.getAttribute('data-page') || '').toLowerCase();
          if (key === aliasKeys[i]) matchedKey = key;
        });
      }
    }
    if (!matchedKey) return false;
    pages.forEach(function(p) {
      var key = (p.getAttribute('data-page') || '').toLowerCase();
      var isTarget = key === matchedKey;
      p.hidden = !isTarget;
      if (isTarget) {
        p.classList.remove('hidden');
        p.classList.add('is-active-page');
      } else {
        p.classList.add('hidden');
        p.classList.remove('is-active-page');
      }
    });
    updateActiveNavLinks(matchedKey);
    if (!skipHash) {
      try {
        if (window.location.hash !== '#' + matchedKey) {
          history.replaceState(null, '', '#' + matchedKey);
        }
      } catch (e) {}
    }
    window.scrollTo({ top: 0, behavior: 'auto' });
    return true;
  }

  function initMultiPage() {
    var pages = document.querySelectorAll('[data-page]');
    if (!pages.length) return;
    // Keep native hidden attribute synced when generated site JS toggles Tailwind's .hidden class
    if (typeof MutationObserver !== 'undefined') {
      pages.forEach(function(page) {
        var observer = new MutationObserver(function() {
          var hasHiddenClass = page.classList.contains('hidden');
          if (!hasHiddenClass && page.hidden) {
            page.hidden = false;
            page.classList.add('is-active-page');
          } else if (hasHiddenClass && !page.hidden) {
            page.hidden = true;
            page.classList.remove('is-active-page');
          }
        });
        observer.observe(page, { attributes: true, attributeFilter: ['class'] });
      });
    }
    var hashSlug = (window.location.hash || '').replace(/^#/, '').trim();
    if (!hashSlug || !switchMultiPage(hashSlug, true)) {
      var firstKey = (pages[0].getAttribute('data-page') || 'home').toLowerCase();
      if (!switchMultiPage('home', true)) {
        switchMultiPage(firstKey, true);
      }
    }
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initMultiPage);
  } else {
    initMultiPage();
  }
  window.addEventListener('hashchange', function() {
    var slug = (window.location.hash || '').replace(/^#/, '').trim();
    if (slug) switchMultiPage(slug, true);
  });

  document.addEventListener('click', function(e) {
    var target = e.target;
    if (!(target instanceof Element)) return;
    var link = target.closest('a[href], [data-route], [data-page-link]');
    if (!link) return;

    var routeAttr = link.getAttribute('data-route') || link.getAttribute('data-page-link');
    if (routeAttr) {
      if (switchMultiPage(routeAttr)) {
        e.preventDefault();
        closeMobileMenus();
        return;
      }
      var elR = findSection(routeAttr.replace(/^#/, ''));
      if (elR) {
        e.preventDefault();
        elR.scrollIntoView({ behavior: 'smooth', block: 'start' });
        closeMobileMenus();
      }
      return;
    }

    var href = (link.getAttribute('href') || '').trim();
    if (!href || /^(https?:|mailto:|tel:|javascript:|data:)/i.test(href)) return;

    if (href.charAt(0) === '#') {
      var hash = href.slice(1).trim();
      if (!hash) {
        e.preventDefault();
        window.scrollTo({ top: 0, behavior: 'smooth' });
        closeMobileMenus();
        return;
      }
      if (switchMultiPage(hash)) {
        e.preventDefault();
        closeMobileMenus();
        return;
      }
      var el = findSection(hash);
      if (el) {
        e.preventDefault();
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        closeMobileMenus();
      }
      return;
    }

    var pageSlug = href.replace(/^\\.\\//, '').replace(/^\\/+/, '').replace(/\\.html$/i, '').split(/[?#]/)[0];
    if (pageSlug) {
      if (switchMultiPage(pageSlug)) {
        e.preventDefault();
        closeMobileMenus();
        return;
      }
      var elP = findSection(pageSlug);
      if (elP) {
        e.preventDefault();
        elP.scrollIntoView({ behavior: 'smooth', block: 'start' });
        closeMobileMenus();
      } else if (window.location.protocol === 'about:') {
        e.preventDefault();
        closeMobileMenus();
        showToast('Showing preview page');
      }
    }
  }, true);
})();
`;

  const safeJs = jsCode
    .replace(/===(?:META|HTML|CSS|JS|END)===[\s\S]*$/i, '')
    .replace(/<\/script>/gi, '<\\/script>');
  const reactRuntimeShim = `
(function() {
  if (window.__web2jsReactRuntime) return;
  window.__web2jsReactRuntime = true;
  function showToast(msg) {
    var existing = document.getElementById('__web2js_toast');
    if (existing) existing.remove();
    var el = document.createElement('div');
    el.id = '__web2js_toast';
    el.textContent = String(msg || '');
    el.setAttribute('role', 'status');
    el.style.cssText = 'position:fixed;bottom:20px;left:50%;transform:translateX(-50%);background:#111;color:#fff;padding:10px 18px;border-radius:10px;font:600 13px system-ui,-apple-system,sans-serif;z-index:2147483647;max-width:calc(100vw - 32px);box-shadow:0 10px 30px rgba(0,0,0,0.28);text-align:center;';
    document.body.appendChild(el);
    setTimeout(function() { if (el.parentNode) el.remove(); }, 3200);
  }
  try { window.alert = function(msg) { showToast(msg); }; } catch (e) {}
  // Guard against raw <a href="#..."> clicks reloading/blanking sandboxed srcdoc iframes
  document.addEventListener('click', function(e) {
    var t = e.target;
    if (!(t instanceof Element)) return;
    var a = t.closest('a[href]');
    if (!a) return;
    var href = (a.getAttribute('href') || '').trim();
    if (href.charAt(0) === '#') {
      e.preventDefault();
      var targetId = href.slice(1).trim();
      if (targetId) {
        var el = document.getElementById(targetId);
        if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }
  }, false);
  document.addEventListener('error', function(e) {
    var img = e.target;
    if (!img || img.tagName !== 'IMG' || img.getAttribute('data-fb')) return;
    img.setAttribute('data-fb', '1');
    var label = (img.getAttribute('alt') || '').trim();
    var isRound = (img.className || '').indexOf('rounded-full') !== -1;
    var initials = label.split(/\\s+/).filter(Boolean).slice(0, 2).map(function(w) { return w[0]; }).join('').toUpperCase();
    var box = document.createElement('div');
    box.className = (img.className || '') + ' flex items-center justify-center bg-gradient-to-br from-neutral-200 to-neutral-300 text-neutral-600 font-semibold select-none';
    box.setAttribute('role', 'img');
    box.setAttribute('aria-label', label || 'Visual placeholder');
    if (isRound && initials) {
      box.textContent = initials;
      box.style.fontSize = '1.1rem';
    } else {
      box.innerHTML = '<svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" opacity="0.45"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="9" cy="9" r="2"/><path d="m21 15-4.5-4.5L7 20"/></svg>';
    }
    if (img.parentNode) img.parentNode.replaceChild(box, img);
  }, true);
})();
`;
  const scriptTag = isReactApp
    ? `<script>\n${dbBridgeScript}\n${reactRuntimeShim}\n</script>\n<script>\n${safeJs}\n</script>`
    : `<script>\n${dbBridgeScript}\n${runtimeShim}\n</script>\n<script>\n${safeJs}\n</script>`;
  const appScriptRe = /<script\b[^>]*\bsrc=["'](?:\.\/|\/)?app\.js(?:\?[^"']*)?["'][^>]*>\s*<\/script>/i;
  if (appScriptRe.test(out)) {
    out = out.replace(appScriptRe, () => scriptTag);
  } else if (out.includes('</body>')) {
    out = out.replace('</body>', () => `${scriptTag}\n</body>`);
  } else {
    out = `${out}\n${scriptTag}`;
  }
  if (typeof window !== 'undefined') {
    out = injectSiteIntegrations(out, loadSiteIntegrations());
  }
  return out;
}

export function buildCloudflareHeaders(): string {
  return `/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  X-Frame-Options: SAMEORIGIN
  Permissions-Policy: camera=(), microphone=(), geolocation=()
`;
}

export function buildProjectReadme(name: string, slug: string): string {
  return `# ${name}

Generated with **web2js**.

## Files
- \`index.html\` — Semantic production HTML5
- \`styles.css\` — Clean responsive CSS with custom theme tokens
- \`app.js\` — Lightweight vanilla JavaScript interactions
- \`_headers\` — Cloudflare Pages recommended HTTP headers

## Hosting Options
1. **web2js Subdomain:** Hosted at \`https://${slug}.${BASE_HOST_DOMAIN}\`
2. **Cloudflare Custom Domain:** Point a CNAME record to \`${EDGE_CNAME_TARGET}\` with Proxy enabled (Orange Cloud) and SSL/TLS set to Full (strict).
3. **Cloudflare Pages:** Upload this ZIP directly in Cloudflare Dashboard → Workers & Pages → Create → Direct Upload.
`;
}
