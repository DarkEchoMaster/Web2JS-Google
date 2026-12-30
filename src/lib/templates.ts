import type { BlockType, NeonAccentId, SiteBlock } from '../types.ts';
import { makeSafeId } from './validation.ts';

export const STUDIO_IMAGES = {
  heroNeon: '/src/assets/images/hero_neon_studio_1798390584123.jpg',
  saasPreview: '/src/assets/images/template_saas_preview_1798390585065.jpg',
  ecommercePreview: '/src/assets/images/template_ecommerce_preview_1798390585366.jpg',
  portfolioPreview: '/src/assets/images/template_portfolio_preview_1798390585580.jpg',
} as const;

export interface BlockCatalogEntry {
  type: BlockType;
  label: string;
  description: string;
}

export const BLOCK_CATALOG: BlockCatalogEntry[] = [
  { type: 'navbar', label: 'Navigation Bar', description: 'Sticky header with links & CTA' },
  { type: 'hero', label: 'Hero Banner', description: 'Headline, subcopy, CTA & media' },
  { type: 'stats', label: 'Metrics Strip', description: '4-column key figures row' },
  { type: 'features', label: 'Features Grid', description: '3-column numbered capabilities' },
  { type: 'gallery', label: 'Showcase Gallery', description: 'Visual cards with captions' },
  { type: 'pricing', label: 'Pricing Tiers', description: '3-tier plan comparison grid' },
  { type: 'testimonials', label: 'Testimonials', description: 'Attributable customer quotes' },
  { type: 'faq', label: 'FAQ Accordion', description: 'Interactive expandable Q&A' },
  { type: 'contact', label: 'Contact Form', description: 'Validated inquiry capture' },
  { type: 'cta', label: 'CTA Banner', description: 'High-contrast conversion band' },
  { type: 'footer', label: 'Footer', description: 'Brand summary and site links' },
  { type: 'custom_html', label: 'Custom HTML', description: 'Drop in raw HTML markup' },
];

export function createBlock(type: BlockType): SiteBlock {
  const id = makeSafeId(type);
  switch (type) {
    case 'navbar':
      return {
        id,
        type,
        label: 'Navigation Bar',
        heading: 'Prism Studio',
        subheading: '',
        ctaLabel: 'Launch App',
        ctaUrl: '#contact',
        items: [
          { id: makeSafeId('i'), title: 'Features', description: '', linkUrl: '#features' },
          { id: makeSafeId('i'), title: 'Showcase', description: '', linkUrl: '#showcase' },
          { id: makeSafeId('i'), title: 'Pricing', description: '', linkUrl: '#pricing' },
          { id: makeSafeId('i'), title: 'FAQ', description: '', linkUrl: '#faq' },
        ],
      };
    case 'hero':
      return {
        id,
        type,
        label: 'New Release',
        heading: 'Build fast, luminous web experiences',
        subheading:
          'Turn bold ideas into responsive, production-ready websites with crisp typography and vibrant color precision.',
        ctaLabel: 'Start Building',
        ctaUrl: '#pricing',
        secondaryCtaLabel: 'Explore Work',
        secondaryCtaUrl: '#showcase',
        align: 'left',
        imageUrl: STUDIO_IMAGES.heroNeon,
      };
    case 'stats':
      return {
        id,
        type,
        label: 'Key Metrics',
        heading: 'Performance Benchmarks',
        subheading: '',
        items: [
          { id: makeSafeId('i'), title: '99.98%', description: 'Global edge uptime' },
          { id: makeSafeId('i'), title: '18ms', description: 'Median TTFB worldwide' },
          { id: makeSafeId('i'), title: '140K+', description: 'Sites exported cleanly' },
          { id: makeSafeId('i'), title: '4.9 / 5', description: 'Creator rating' },
        ],
      };
    case 'features':
      return {
        id,
        type,
        label: 'Features',
        heading: 'Engineered for modern shipping velocity',
        subheading: 'Every section compiles into clean semantic HTML, CSS variables, and zero-dependency JavaScript.',
        align: 'left',
        items: [
          {
            id: makeSafeId('i'),
            title: 'Visual Block Composition',
            description: 'Arrange responsive sections with instant live preview and granular content editing.',
          },
          {
            id: makeSafeId('i'),
            title: 'Clean Code Output',
            description: 'Export crisp HTML5, CSS custom properties, and accessible JS ready for any host.',
          },
          {
            id: makeSafeId('i'),
            title: 'Cloudflare Edge Ready',
            description: 'Point custom domains with CNAME verification and security headers out of the box.',
          },
        ],
      };
    case 'gallery':
      return {
        id,
        type,
        label: 'Showcase',
        heading: 'Featured launches',
        subheading: 'Recent sites crafted and deployed on custom domains.',
        items: [
          {
            id: makeSafeId('i'),
            title: 'Pulse Workspace',
            description: 'Real-time product dashboard marketing site with dark/light theming.',
            imageUrl: STUDIO_IMAGES.saasPreview,
          },
          {
            id: makeSafeId('i'),
            title: 'Kinetix Audio',
            description: 'Direct-to-consumer acoustic hardware drop with neon editorial frames.',
            imageUrl: STUDIO_IMAGES.ecommercePreview,
          },
          {
            id: makeSafeId('i'),
            title: 'Atelier Nord',
            description: 'Architecture & spatial design portfolio with full-bleed galleries.',
            imageUrl: STUDIO_IMAGES.portfolioPreview,
          },
        ],
      };
    case 'pricing':
      return {
        id,
        type,
        label: 'Pricing',
        heading: 'Clear plans for every team',
        subheading: 'Start free on a web2js.com subdomain and upgrade when you connect custom domains.',
        items: [
          {
            id: makeSafeId('i'),
            title: 'Starter',
            description: 'For personal launches and quick prototypes.',
            price: '$0',
            meta: '/mo',
            features: ['3 published sites', 'web2js.com subdomain', 'Clean ZIP export'],
            linkUrl: '#contact',
          },
          {
            id: makeSafeId('i'),
            title: 'Creator Pro',
            description: 'For designers and founders shipping weekly.',
            price: '$24',
            meta: '/mo',
            features: ['Unlimited sites', 'Cloudflare custom domains', 'Real-time analytics'],
            linkUrl: '#contact',
          },
          {
            id: makeSafeId('i'),
            title: 'Studio',
            description: 'For agencies delivering client web systems.',
            price: '$79',
            meta: '/mo',
            features: ['Team collaboration', 'White-label exports', 'Priority DNS support'],
            linkUrl: '#contact',
          },
        ],
      };
    case 'testimonials':
      return {
        id,
        type,
        label: 'Testimonials',
        heading: 'Trusted by independent makers',
        subheading: 'Real outcomes from founders, designers, and engineers.',
        items: [
          {
            id: makeSafeId('i'),
            title: 'Maya Chen',
            meta: 'Founder, Kinetic Labs',
            description: 'We launched our product landing page in one afternoon and exported clean code directly into our repo.',
          },
          {
            id: makeSafeId('i'),
            title: 'David Ortiz',
            meta: 'Creative Director, Formline',
            description: 'The drag-and-drop editing plus custom Cloudflare domain verification removed hours of deployment friction.',
          },
          {
            id: makeSafeId('i'),
            title: 'Sora Takahashi',
            meta: 'Lead Engineer, Lumen Audio',
            description: 'No bloated runtime or lock-in. Just fast semantic pages scoring high out of the gate.',
          },
        ],
      };
    case 'faq':
      return {
        id,
        type,
        label: 'FAQ',
        heading: 'Frequently asked questions',
        subheading: 'Everything you need to know about hosting, code export, and custom domains.',
        items: [
          {
            id: makeSafeId('i'),
            title: 'Can I export the full source code?',
            description: 'Yes. Every site downloads as a clean ZIP containing index.html, styles.css, app.js, and Cloudflare _headers.',
          },
          {
            id: makeSafeId('i'),
            title: 'How do Cloudflare custom domains connect?',
            description: 'Add a CNAME pointing to edge.web2js.com and a TXT record for instant ownership verification.',
          },
          {
            id: makeSafeId('i'),
            title: 'Do I own the generated sites?',
            description: 'Completely. Host them on web2js.com, Cloudflare Pages, or any static server with zero vendor lock-in.',
          },
        ],
      };
    case 'contact':
      return {
        id,
        type,
        label: 'Contact',
        heading: 'Start your next project',
        subheading: 'Send us a note and our team will reply within one business day.',
        ctaLabel: 'Send Message',
      };
    case 'cta':
      return {
        id,
        type,
        label: 'Get Started',
        heading: 'Ready to publish your site?',
        subheading: 'Deploy to a free web2js.com subdomain or connect your Cloudflare domain in minutes.',
        ctaLabel: 'Launch Now',
        ctaUrl: '#contact',
      };
    case 'footer':
      return {
        id,
        type,
        label: 'Footer',
        heading: 'Prism Studio',
        subheading: '© 2026 Prism Studio. Crafted with web2js.',
        items: [
          { id: makeSafeId('i'), title: 'Features', description: '', linkUrl: '#features' },
          { id: makeSafeId('i'), title: 'Pricing', description: '', linkUrl: '#pricing' },
          { id: makeSafeId('i'), title: 'Contact', description: '', linkUrl: '#contact' },
        ],
      };
    case 'custom_html':
      return {
        id,
        type,
        label: 'Custom HTML',
        heading: 'Custom Embed Block',
        subheading: 'Direct HTML snippet inside a responsive container.',
        customHtml: `<div class="card" style="text-align:center;">\n  <h3>Custom HTML Section</h3>\n  <p style="color:var(--muted);margin-top:8px;">Edit this markup directly in the inspector panel.</p>\n</div>`,
      };
  }
}

export interface SiteTemplate {
  id: string;
  name: string;
  category: string;
  description: string;
  accentId: NeonAccentId;
  darkTheme: boolean;
  previewImage: string;
  promptHint: string;
  blocks: () => SiteBlock[];
}

export const STARTER_TEMPLATES: SiteTemplate[] = [
  {
    id: 'neon-saas',
    name: 'Pulse Analytics',
    category: 'SaaS Product',
    description: 'Vibrant dark product launch site with metrics strip, pricing tiers, and FAQ.',
    accentId: 'cyan',
    darkTheme: true,
    previewImage: STUDIO_IMAGES.saasPreview,
    promptHint: 'SaaS product site for Pulse Analytics, real-time cloud observability with pricing tiers',
    blocks: () => [
      { ...createBlock('navbar'), heading: 'Pulse Cloud' },
      {
        ...createBlock('hero'),
        label: 'Product Platform',
        heading: 'Real-time clarity for every deployment',
        subheading:
          'Pulse tracks edge latency, error spikes, and traffic surges across every region with zero sampling delays.',
        ctaLabel: 'Start Free Trial',
        imageUrl: STUDIO_IMAGES.saasPreview,
      },
      createBlock('stats'),
      createBlock('features'),
      createBlock('pricing'),
      createBlock('faq'),
      createBlock('cta'),
      { ...createBlock('footer'), heading: 'Pulse Cloud', subheading: '© 2026 Pulse Cloud Inc.' },
    ],
  },
  {
    id: 'kinetix-drop',
    name: 'Kinetix Audio',
    category: 'Product Launch',
    description: 'High-contrast hardware store drop with electric coral rim lighting & gallery.',
    accentId: 'magenta',
    darkTheme: true,
    previewImage: STUDIO_IMAGES.ecommercePreview,
    promptHint: 'Product launch page for Kinetix Audio wireless reference headphones with bold dark design',
    blocks: () => [
      { ...createBlock('navbar'), heading: 'Kinetix Audio', ctaLabel: 'Pre-Order' },
      {
        ...createBlock('hero'),
        label: 'Series 01 Drop',
        heading: 'Studio acoustics without the tether',
        subheading:
          'Machined aluminum drivers, adaptive spatial tuning, and 48-hour battery life engineered for late-night creators.',
        ctaLabel: 'Reserve Pair — $349',
        secondaryCtaLabel: 'Specs & Gallery',
        imageUrl: STUDIO_IMAGES.ecommercePreview,
      },
      {
        ...createBlock('stats'),
        items: [
          { id: makeSafeId('i'), title: '48 hrs', description: 'Battery per charge' },
          { id: makeSafeId('i'), title: '40mm', description: 'Beryllium drivers' },
          { id: makeSafeId('i'), title: '24-bit', description: 'Lossless wireless' },
          { id: makeSafeId('i'), title: '218g', description: 'Featherweight frame' },
        ],
      },
      createBlock('gallery'),
      createBlock('testimonials'),
      createBlock('contact'),
      { ...createBlock('footer'), heading: 'Kinetix Audio', subheading: '© 2026 Kinetix Acoustic Lab.' },
    ],
  },
  {
    id: 'atelier-portfolio',
    name: 'Atelier Nord',
    category: 'Design Studio',
    description: 'Architectural portfolio combining bright clarity with violet & cyan highlights.',
    accentId: 'violet',
    darkTheme: false,
    previewImage: STUDIO_IMAGES.portfolioPreview,
    promptHint: 'Modern architecture and digital design studio portfolio in light mode with violet accents',
    blocks: () => [
      { ...createBlock('navbar'), heading: 'Atelier Nord', ctaLabel: 'Book Call' },
      {
        ...createBlock('hero'),
        label: 'Architecture & Digital',
        heading: 'Spaces shaped by light and geometry',
        subheading:
          'We design cultural pavilions, digital brand systems, and flagship retail interiors across Copenhagen and Tokyo.',
        ctaLabel: 'View Selected Work',
        imageUrl: STUDIO_IMAGES.portfolioPreview,
      },
      createBlock('gallery'),
      createBlock('features'),
      createBlock('testimonials'),
      createBlock('contact'),
      { ...createBlock('footer'), heading: 'Atelier Nord', subheading: '© 2026 Atelier Nord Studio.' },
    ],
  },
];
