import JSZip from 'jszip';
import {
  buildCloudflareHeaders,
  buildProjectReadme,
  buildSingleFileHtml,
} from './siteCompiler.ts';
import { generateCloudflareWorkerBundle } from './cloudflareWorker.ts';
import { extractProjectManifest } from './projectManifest.ts';
import type { WebsiteDocument } from '../types.ts';

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function downloadSiteZip(options: {
  id?: string;
  name: string;
  slug: string;
  description?: string;
  customDomain?: string;
  visibility?: 'public' | 'unlisted';
  htmlCode: string;
  cssCode: string;
  jsCode: string;
}): Promise<void> {
  const zip = new JSZip();
  zip.file('index.html', options.htmlCode);
  zip.file('styles.css', options.cssCode);
  zip.file('app.js', options.jsCode);
  zip.file('_headers', buildCloudflareHeaders());
  zip.file('README.md', buildProjectReadme(options.name, options.slug));

  const manifest = extractProjectManifest(options.htmlCode);
  if (manifest) {
    const backendFolder = zip.folder('backend');
    if (backendFolder) {
      backendFolder.file('plan.json', JSON.stringify(manifest.plan, null, 2));
      if (manifest.plan.backend.schemaJson) {
        backendFolder.file('schema.json', manifest.plan.backend.schemaJson);
      }
      if (manifest.plan.backend.apiBlueprintJs) {
        backendFolder.file('api-blueprint.js', manifest.plan.backend.apiBlueprintJs);
      }
    }
  }

  const bundle = generateCloudflareWorkerBundle({
    id: options.id || options.slug || 'web2js-site',
    name: options.name,
    slug: options.slug,
    description: options.description || '',
    customDomain: options.customDomain || '',
    visibility: options.visibility || 'public',
    htmlCode: options.htmlCode,
    cssCode: options.cssCode,
    jsCode: options.jsCode,
  });

  const workerFolder = zip.folder('cloudflare-worker');
  if (workerFolder) {
    workerFolder.file('worker.ts', bundle.workerTs);
    workerFolder.file('schema.sql', bundle.schemaSql);
    workerFolder.file('wrangler.toml', bundle.wranglerToml);
    workerFolder.file('package.json', bundle.workerPackageJson);
    workerFolder.file('DEPLOY_CLOUDFLARE.md', bundle.deployGuideMd);
  }

  const blob = await zip.generateAsync({ type: 'blob' });
  triggerBlobDownload(blob, `${options.slug || 'web2js-site'}.zip`);
}

export async function downloadCloudflareWorkerZip(
  site: Pick<
    WebsiteDocument,
    'id' | 'name' | 'slug' | 'description' | 'customDomain' | 'visibility' | 'htmlCode' | 'cssCode' | 'jsCode'
  >
): Promise<void> {
  const bundle = generateCloudflareWorkerBundle(site);
  const zip = new JSZip();
  zip.file('worker.ts', bundle.workerTs);
  zip.file('schema.sql', bundle.schemaSql);
  zip.file('wrangler.toml', bundle.wranglerToml);
  zip.file('package.json', bundle.workerPackageJson);
  zip.file('DEPLOY_CLOUDFLARE.md', bundle.deployGuideMd);
  zip.file('index.html', site.htmlCode);
  zip.file('styles.css', site.cssCode);
  zip.file('app.js', site.jsCode);

  const blob = await zip.generateAsync({ type: 'blob' });
  triggerBlobDownload(blob, `${site.slug || 'web2js-site'}-worker-d1.zip`);
}

export function downloadSingleHtml(options: {
  slug: string;
  htmlCode: string;
  cssCode: string;
  jsCode: string;
}): void {
  const single = buildSingleFileHtml(options.htmlCode, options.cssCode, options.jsCode);
  const blob = new Blob([single], { type: 'text/html;charset=utf-8' });
  triggerBlobDownload(blob, `${options.slug || 'web2js-site'}.html`);
}
