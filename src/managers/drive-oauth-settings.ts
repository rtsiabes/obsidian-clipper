import { identify, Preference, renewSession, silentGrant } from '../utils/drive-renewal';
import browser from '../utils/browser-polyfill';
import { redirectOrigin, authRequest, createFolder, OAuthSession, OAuthTarget, parseGrant, preferenceKey, sessionKey, uploadOAuthFiles } from '../utils/drive-oauth';

function launch(url: string) {
	return new Promise<string>((resolve, reject) => {
		chrome.identity.launchWebAuthFlow({ interactive: true, url }, callback => {
			const error = chrome.runtime.lastError;
			if (error || !callback) reject(new Error('Edge did not complete sign-in. Check the redirect URI, account access and browser support.'));
			else resolve(callback);
		});
	});
}

type Folder = Pick<OAuthTarget, 'folderId' | 'folderName'>;

export async function initializeOAuth() {
	const el = (id: string) => document.getElementById('oauth-' + id)!;
	const button = (id: string) => el(id) as HTMLButtonElement;
	const input = (id: string) => el(id) as HTMLInputElement;
	const target = el('target') as HTMLSelectElement;
	const client = input('client');
	const name = input('name');
	const backup = input('backup');
	const redirect = input('redirect');
	const result = el('result');
	const testResult = el('test-result');
	const login = button('login');
	const create = button('create');
	const test = button('test');
	const renew = button('renew');
	const reset = button('reset');
	const copy = button('copy');
	const supported = typeof chrome !== 'undefined' && !!chrome.identity?.launchWebAuthFlow && !!chrome.identity?.getRedirectURL && !!chrome.storage?.session;
	let saved = (await browser.storage.local.get(preferenceKey))[preferenceKey] as Preference | undefined;
	if (!saved?.active) saved = undefined;
	let remembered: Folder | undefined;
	const root = { folderId: 'root', folderName: 'My Drive' };

	function showDestination() {
		el('active').textContent = saved ? 'Drive saves enabled · ' + saved.folderName : 'Google Drive is disconnected.';
		if (saved && saved.folderId !== 'root') {
			remembered = { folderId: saved.folderId, folderName: saved.folderName };
			target.querySelector('option[value="reuse"]')?.remove();
			target.add(new Option(remembered.folderName, 'reuse'));
		}
		target.value = saved && saved.folderId !== 'root' ? 'reuse' : 'root';
		backup.checked = !!saved?.backupOnSave;
	}

	function controls(busy = false) {
		const connected = !!saved;
		const editing = connected && client.value.trim() !== saved?.client;
		el('new-folder').hidden = target.value !== 'new';
		create.hidden = !connected || editing;
		reset.hidden = !connected;
		login.textContent = connected ? 'Reconnect with Google' : 'Connect with Google';
		login.disabled = busy || !supported;
		test.disabled = renew.disabled = busy || !supported || !saved?.account || editing || target.value === 'new';
		create.disabled = busy || !supported;
		reset.disabled = client.disabled = target.disabled = name.disabled = backup.disabled = busy;
		copy.disabled = !redirect.value;
	}

	async function run(message: string, task: () => Promise<void>, output = result) {
		controls(true);
		testResult.textContent = '';
		output.textContent = message;
		try { await task(); }
		catch (err) {
			output.textContent = (err as Error).message;
			if (saved && output === result && target.value !== 'new') showDestination();
		} finally { controls(); }
	}

	function selectedFolder() {
		return target.value === 'reuse' && remembered ? remembered : root;
	}

	async function store(pref: Preference) {
		await browser.storage.local.set({ [preferenceKey]: pref });
		saved = pref;
		result.textContent = 'Saving to ' + pref.folderName + '.';
	}

	async function session(pref: Preference): Promise<OAuthSession> {
		const cached = (await chrome.storage.session.get(sessionKey))[sessionKey];
		const grant = cached?.sessionId === pref.sessionId ? cached : undefined;
		return { ...pref, token: grant?.token || '', expires: grant?.expires || 0, renew: rejected => renewSession(pref, rejected) };
	}

	showDestination();
	if (saved) client.value = saved.client;
	controls();
	reset.onclick = () => run('Disconnecting…', async () => {
		await browser.storage.local.remove([preferenceKey, 'driveLastSave']);
		saved = remembered = undefined;
		target.querySelector('option[value="reuse"]')?.remove();
		showDestination();
		if (typeof chrome !== 'undefined') await chrome.storage?.session?.remove(sessionKey);
		result.textContent = 'Disconnected on this device. Your files are unchanged.';
	});
	if (!supported) {
		el('support').textContent = 'This browser lacks the required identity or session storage APIs. Use a supported Edge or Chrome build.';
		return;
	}
	redirect.value = redirectOrigin();
	copy.onclick = async () => {
		try { await navigator.clipboard.writeText(redirect.value); copy.textContent = 'Copied'; }
		catch { redirect.select(); copy.textContent = 'Copy selected URI manually'; }
	};
	client.oninput = () => {
		controls();
		result.textContent = saved && client.value.trim() !== saved.client ? 'Reconnect to use the new client ID. Current saves are unchanged.' : '';
	};
	target.onchange = async () => {
		controls();
		testResult.textContent = '';
		if (!saved || client.value.trim() !== saved.client) return;
		if (target.value === 'new') {
			result.textContent = 'Enter a name and create the folder to switch destinations.';
			name.focus();
			return;
		}
		const pref = saved;
		await run('Saving destination…', async () => {
			await store({ ...pref, ...selectedFolder(), backupOnSave: backup.checked });
			showDestination();
		});
	};
	backup.onchange = async () => {
		if (!saved || client.value.trim() !== saved.client) return;
		const pref = saved;
		await run('Updating backup…', async () => {
			try { await store({ ...pref, backupOnSave: backup.checked }); }
			catch (error) { backup.checked = pref.backupOnSave; throw error; }
			result.textContent = backup.checked ? 'Automatic backup enabled.' : 'Automatic backup disabled. Direct Drive saves remain enabled.';
		});
	};
	login.onclick = () => run('Waiting for Google…', async () => {
		const id = client.value.trim();
		const auth = authRequest(id, redirect.value);
		const grant = parseGrant(await launch(auth.url), redirect.value, auth.state);
		const account = await identify(grant);
		const changed = saved && (saved.client !== id || saved.account?.permissionId !== account.permissionId);
		if (changed && target.value === 'reuse') throw new Error('Choose My Drive or a new folder for this account or client, then reconnect.');
		const folder = target.value === 'new' ? await createFolder(grant, name.value) : selectedFolder();
		const pref = { ...folder, client:id, account, active:true, sessionId:crypto.randomUUID(), backupOnSave:backup.checked };
		await chrome.storage.session.set({ [sessionKey]: { ...grant, ...pref } });
		await store(pref);
		if (changed) {
			remembered = undefined;
			target.querySelector('option[value="reuse"]')?.remove();
		}
		showDestination();
	});
	create.onclick = () => run('Creating folder…', async () => {
		if (!saved || target.value !== 'new') return;
		const folder = await createFolder(await session(saved), name.value);
		await store({ ...saved, ...folder, backupOnSave:backup.checked });
		showDestination();
	});
	renew.onclick = () => run('Testing silent sign-in…', async () => {
		if (!saved?.account) return;
		await silentGrant(saved.client, saved.account);
		testResult.textContent = 'Silent sign-in succeeded for the same account. No files were uploaded.';
	}, testResult);
	test.onclick = () => run('Uploading test note…', async () => {
		if (!saved) return;
		const filename = 'Clipper OAuth test ' + crypto.randomUUID().slice(0,8) + '.md';
		await uploadOAuthFiles(await session(saved), [{name:filename, blob:new Blob(['# Google Drive upload test\n\nSaved directly from Web Clipper.'], {type:'text/markdown'})}]);
		testResult.textContent = 'Uploaded ' + filename + ' to ' + saved.folderName + '.';
	}, testResult);
}
