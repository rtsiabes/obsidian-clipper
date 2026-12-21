import { redirectOrigin, authRequest, checkGrant, Grant, OAuthTarget, parseGrant, preferenceKey, sessionKey } from './drive-oauth';

export interface Account { permissionId: string; email?: string }
export interface Preference extends OAuthTarget { active: boolean; sessionId: string; account?: Account }
const reconnect = 'Silent sign-in unavailable. Connect with Google again in General settings.';

export async function identify(grant: Grant, fetcher = fetch): Promise<Account> {
	checkGrant(grant);
	const response = await fetcher('https://www.googleapis.com/drive/v3/about?fields=user(permissionId,emailAddress)', {
		headers: { Authorization: 'Bearer ' + grant.token }, credentials: 'omit', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(15000)
	});
	if (!response.ok) throw new Error('Cannot verify the Google account (HTTP ' + response.status + '). Check that the Drive API is enabled.');
	const { user } = await response.json();
	if (!user?.permissionId || typeof user.permissionId !== 'string') throw new Error('Drive did not confirm the account identifier.');
	return { permissionId: user.permissionId, email: user.emailAddress };
}

function launchSilent(url: string) {
	return new Promise<string>((resolve, reject) => {
		const timer = setTimeout(() => reject(new Error(reconnect)), 20000);
		try {
			chrome.identity.launchWebAuthFlow({ interactive: false, url }, callback => {
				clearTimeout(timer);
				if (chrome.runtime.lastError || !callback) reject(new Error(reconnect));
				else resolve(callback);
			});
		} catch {
			clearTimeout(timer);
			reject(new Error(reconnect));
		}
	});
}

export async function silentGrant(client: string, account: Account): Promise<Grant> {
	if (!chrome.identity?.launchWebAuthFlow || !chrome.identity.getRedirectURL) throw new Error(reconnect);
	const redirect = redirectOrigin();
	const auth = authRequest(client, redirect, { email:account.email });
	const callback = await launchSilent(auth.url);
	const grant = parseGrant(callback, redirect, auth.state);
	const confirmed = await identify(grant);
	if (confirmed.permissionId !== account.permissionId) throw new Error('Google selected a different account. Reconnect with the original account. No upload was attempted with the new account.');
	return grant;
}

// All saves in this worker share a single renewal for the current activation.
const pending = new Map<string, Promise<Grant>>();

async function refresh(pref: Preference, rejected: string): Promise<Grant> {
	if (!pref.account?.permissionId || !chrome.storage?.session) throw new Error(reconnect);
	const cached = (await chrome.storage.session.get(sessionKey))[sessionKey];
	if (cached?.sessionId === pref.sessionId && cached.token && cached.token !== rejected && cached.expires > Date.now()+30000) {
		return {token:cached.token, expires:cached.expires};
	}
	const grant = await silentGrant(pref.client, pref.account);
	const current = (await chrome.storage.local.get(preferenceKey))[preferenceKey];
	if (!current?.active || current.sessionId !== pref.sessionId) throw new Error('Google Drive save method changed. Try saving again.');
	await chrome.storage.session.set({ [sessionKey]: { ...pref, ...grant } });
	return grant;
}

export function renewSession(pref: Preference, rejected: string): Promise<Grant> {
	const existing = pending.get(pref.sessionId);
	if (existing) return existing;
	const renewal = refresh(pref, rejected).finally(() => pending.delete(pref.sessionId));
	pending.set(pref.sessionId, renewal);
	return renewal;
}
