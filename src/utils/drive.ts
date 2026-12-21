export interface DriveFile { name: string; blob: Blob }
export type DriveUploadProgress = (message: string) => void | Promise<void>;

export function driveNoteName(name: string): string {
	const clean = name.replace(/\.md$/i, '').replace(/[\\/:*?"<>|\x00-\x1f]/g, ' ').trim().slice(0, 110).replace(/[. ]+$/, '') || 'Web clip';
	return clean + '.md';
}
