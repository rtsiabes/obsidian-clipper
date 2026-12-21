# Set up Google Drive for the clipper and future reader

For testing, use one **External** project for both components. Only the clipper needs a client today. Google [does not allow conversion of a Personal project](https://support.google.com/cloud/answer/15549945?hl=en). If the current project already says External, use it for development.

## 1. Prepare the test project on your PC

1. [Create a project](https://console.cloud.google.com/projectcreate) with a name such as Clip Library Dev. Select it in the top project switcher. Check that project every time you follow a console link.
2. [Enable the Google Drive API](https://console.cloud.google.com/apis/library/drive.googleapis.com). If the button says Manage, it is enabled.
3. Open [Google Auth Platform](https://console.cloud.google.com/auth/overview) and click **Get started**. Enter a product name you control, a support email and a contact email. Choose **External** for Audience, accept the terms after review and click **Create**. If already configured, check Audience before continuing.
4. Under [Audience](https://console.cloud.google.com/auth/audience), keep **Testing**, select **Add users** and add the Google account you will use on your phone. Save. Testing permits up to 100 test users. Drive consent expires after seven days in Testing, so expect periodic consent even if silent sign-in works.
5. Under [Data Access](https://console.cloud.google.com/auth/scopes), select **Add or remove scopes**. Filter for the exact scope below. Select it, click **Update**, then **Save**. You can enter the scope manually if necessary. It permits creating files and accessing files granted to the application. The clipper only uploads and checks the signed-in account.

    https://www.googleapis.com/auth/drive.file

## 2. Register one clipper client

1. Install the signed Android update over the existing installation. On Windows, export any settings you want to keep from your previous unpacked copy. Disable the old copy and use **Load unpacked** on edge://extensions to load the updated dist folder. A change of ID gives Windows a new storage area, so reconnect and import settings as needed. Open Web Clipper settings → General → Google Drive backup → Connect Google Drive. Tap **Copy redirect URI**. Both the unpacked Windows build and signed Android build use the same extension ID from v1.8.6.13 onward. The expected redirect URI is `https://oegcbbhocjpnmmkepfhajnjbjfgcdpbc.chromiumapp.org`. If Windows shows a different address, check that you opened the updated extension.
2. Go to [Clients](https://console.cloud.google.com/auth/clients) → **Create client**. Choose **Web application** for the browser extension, including Edge Android. Name it Clip Library – Clipper Dev. Leave Authorized JavaScript origins blank.
3. Under **Authorized redirect URIs**, register the shared address once. If the exact address is already registered on this client, leave it unchanged. Use exactly what the extension copied, with no added path or slash. Click **Create**. Use the same client ID on both devices. A future store listing may use another extension ID. Confirm the callback before release.
4. Copy the client ID ending in .apps.googleusercontent.com. No client secret, JSON file, API key or service account is needed in the extension. Never paste a secret into the extension or a chat.

## 3. Connect and save

1. Paste the Web client ID. Choose **My Drive (top level)** or **New folder in My Drive…** and enter a folder name. Click **Connect with Google** and choose your test account. The selected destination activates automatically. If Google reports redirect_uri_mismatch, compare the URI in its error details with this client's registered URI.
2. After sign-in you can also change the destination. Selecting My Drive or a remembered folder saves immediately. For a new folder, enter its name and click **Create folder**. Creating a folder always makes a new one. The previous destination remains active until creation succeeds.
3. Optional backup of clips saved to Obsidian or files is controlled by the checkbox. Changes save immediately when connected. To use Drive as the primary action, select **Save to Google Drive** under Save behavior.
4. **Connection tests (optional)** contains **Test silent sign-in** and **Upload test note**. Neither is required. Only the latter creates a Markdown file. Tests use the active folder and never switch the destination.

The access token is held in extension session storage. The clipper checks the account ID before renewing. Disconnect removes local authorization. To revoke access, use [Google Account connections](https://myaccount.google.com/connections).

## 4. Add the reader later

Create a separate client in the same development project once you know the reader platform. For a web reader use its own Web application client and HTTPS callback. For a native Android reader register its package name and signing certificate SHA-1. Each client signs in separately. Do not copy tokens between clients. Google supports [cross-client consent](https://developers.google.com/identity/protocols/oauth2/cross-client-identity) within a product.

Use the same test account and drive.file. Before building the reading interface, verify that the reader can discover and open a Markdown note and its attachment created by this project's clipper. Shared consent alone does not prove file visibility. Existing files created outside this project may require explicit selection through Google Picker. See [Drive scope guidance](https://developers.google.com/workspace/drive/api/guides/api-specific-auth).

## Before distribution

[Google requires separate development and production projects](https://developers.google.com/identity/protocols/oauth2/policies). When ready, configure a production project with its own clipper and reader clients, final callback addresses, verified brand, public homepage, privacy policy and terms. Keep development credentials separate. Test production file access separately. Package the public client ID in the release so end users only sign in. Do not embed a client secret. Review the final sign-in flow and Google's verification requirements before publishing.
