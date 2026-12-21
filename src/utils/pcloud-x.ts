import { PcloudFile, pcloudNoteName, PcloudUploadProgress } from './pcloud';

interface XMedia { type: string; url?: string; poster?: string; alt?: string }
export interface XPost { id: string; url: string; handle?: string; author?: string; postedAt?: string; text?: string; links: string[]; media: XMedia[]; truncated?: boolean; quote?: XPost }

export function xPostUrl(value: string): boolean {
	try { const url = new URL(value); return url.protocol === 'https:' && /^(?:(?:www|mobile)\.)?(?:x|twitter)\.com$/i.test(url.hostname) && /^\/(?:i\/(?:web\/)?|[\w]+\/)status\/\d+(?:\/|$)/.test(url.pathname); } catch { return false; }
}

function safeLink(value?: string): string {
	try { const url = new URL(value || ''); return /^https?:$/.test(url.protocol) ? url.href.replace(/[<>]/g, '') : ''; } catch { return ''; }
}

const markdownText = (value: string) => value.replace(/[\\`*_{}\[\]<>#]/g, '\\$&');
const mediaLimit = 18 * 1024 * 1024;
const archiveLimit = 30 * 1024 * 1024;

async function fetchMedia(value: string | undefined, remaining: number, fetcher: typeof fetch): Promise<Blob | null> {
	try {
		const url = new URL(value || '');
		if (url.protocol !== 'https:' || !/^(?:pbs|video|abs)\.twimg\.com$/i.test(url.hostname) || remaining <= 0) return null;
		const response = await fetcher(url.href, { credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(20000) });
		const type = (response.headers.get('content-type') || '').split(';')[0];
		if (!response.ok || !/^(?:image|video)\//.test(type) || /svg|mpegurl/i.test(type) || !response.body) return null;
		const limit = Math.min(mediaLimit, remaining);
		if (+ (response.headers.get('content-length') || 0) > limit) return null;
		const reader = response.body.getReader();
		const chunks: Uint8Array[] = [];
		let size = 0;
		try {
			while (true) {
				const { value, done } = await reader.read();
				if (done) break;
				size += value.byteLength;
				if (size > limit) return null;
				chunks.push(value);
			}
		} finally { await reader.cancel().catch(() => {}); }
		return new Blob(chunks as BlobPart[], { type });
	} catch { return null; }
}

export async function buildXClip(post: XPost, fetcher = fetch, progress?: PcloudUploadProgress): Promise<PcloudFile[]> {
	if (!post || !/^\d{1,24}$/.test(post.id) || !xPostUrl(post.url)) throw new Error('Could not identify the X post.');
	const handle = (post.handle || 'post').replace(/[^a-z0-9_]/gi, '');
	const prefix = `X - @${handle} - ${post.id} - ${crypto.randomUUID().slice(0, 8)}`;
	const files: PcloudFile[] = [];
	let bytes = 0;
	const savedMedia = new Map<string, string>();
	async function attach(url?: string): Promise<string> {
		if (!url) return '';
		const existing = savedMedia.get(url);
		if (existing) return existing;
		await progress?.('Downloading post media…');
		const blob = await fetchMedia(url, archiveLimit - bytes, fetcher);
		if (!blob) return '';
		const extension = ({ 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif', 'video/mp4': 'mp4', 'video/webm': 'webm' } as Record<string, string>)[blob.type];
		if (!extension) return '';
		const name = `${prefix} - media ${files.length + 1}.${extension}`;
		files.push({ name, blob });
		bytes += blob.size;
		savedMedia.set(url, name);
		return name;
	}

	async function render(item: XPost, quoted: boolean): Promise<string> {
		const author = markdownText(item.author || (item.handle ? `@${item.handle}` : 'X post'));
		const original = safeLink(item.url);
		const lines = [quoted ? `## Quoted post — ${author}` : `# ${author}`, item.handle ? `@${markdownText(item.handle)}` : '', item.postedAt || '', original ? `[Original post](<${original}>)` : '', markdownText(item.text || '')];
		for (const media of (Array.isArray(item.media) ? item.media : []).slice(0, 12)) {
			const attached = await attach(media.url);
			if (attached) {
				lines.push(media.type === 'video' ? `[Video](<${attached}>)` : `![${markdownText(media.alt || (media.type === 'poster' ? 'Video preview' : 'Image'))}](<${attached}>)`);
				if (media.type === 'poster' && original) lines.push(`[Video on X](<${original}>)`);
			}
			else if (media.type === 'video' || media.type === 'poster' || media.type === 'unavailable') {
				const poster = await attach(media.poster || (media.type === 'poster' ? media.url : undefined));
				if (poster) lines.push(`![Video preview](<${poster}>)`);
				lines.push(original ? `[Video on X](<${original}>)` : 'Video playback was unavailable.');
			} else if (safeLink(media.url)) lines.push(`[Image on X](<${safeLink(media.url)}>)`);
		}
		for (const url of (Array.isArray(item.links) ? item.links : []).map(safeLink).filter(Boolean)) lines.push(`<${url}>`);
		if (item.truncated) lines.push('_Visible preview; the post was not expanded._');
		return lines.filter(Boolean).join('\n\n');
	}
	const markdown = `---\nsource: "${post.url}"\ncreated: "${new Date().toISOString()}"\n---\n\n${await render(post, false)}${post.quote ? `\n\n${await render(post.quote, true)}` : ''}\n`;
	return [{ name: pcloudNoteName(prefix), blob: new Blob([markdown], { type: 'text/markdown;charset=utf-8' }) }, ...files];
}
