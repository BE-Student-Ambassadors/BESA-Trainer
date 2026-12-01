#run once on your own computer to connect the Google account work tracking reads from (see README's Work tracking).
#Sign in as ucscbesa@ucsc.edu when the browser opens. It prints the refresh token to store as a Firebase secret. Never deployed.
#  GOOGLE_TRACKING_CLIENT_ID=... GOOGLE_TRACKING_CLIENT_SECRET=... python connect_google.py
import http.server
import os
import secrets
import urllib.parse
import webbrowser

import requests
from dotenv import load_dotenv

from tracking_sources import GOOGLE_SCOPES

#the two values can also go in .env.local (git-ignored), the same file main.py reads. It wins over anything exported in
#the terminal, so an old client id left in the shell can't be used by mistake.
load_dotenv(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env.local"), override=True)
PORT = 8765
REDIRECT_URI = f"http://localhost:{PORT}"
CLIENT_ID = (os.getenv("GOOGLE_TRACKING_CLIENT_ID") or "").strip()
CLIENT_SECRET = (os.getenv("GOOGLE_TRACKING_CLIENT_SECRET") or "").strip()
if not CLIENT_ID or not CLIENT_SECRET:
    raise SystemExit("GOOGLE_TRACKING_CLIENT_ID and GOOGLE_TRACKING_CLIENT_SECRET aren't set. Put them in besa-api/.env.local "
                     "(GOOGLE_TRACKING_CLIENT_ID=... on its own line, and the same for the secret) and save the file, then run this again.")
state = secrets.token_urlsafe(16)
received = {}


class Handler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        received.update(urllib.parse.parse_qsl(urllib.parse.urlparse(self.path).query))
        self.send_response(200)
        self.end_headers()
        self.wfile.write(b"Done - you can close this tab and go back to the terminal.")

    def log_message(self, *args):
        pass


#prompt=consent is what makes Google hand out a refresh token even if this account already said yes once
url = "https://accounts.google.com/o/oauth2/v2/auth?" + urllib.parse.urlencode({
    "client_id": CLIENT_ID, "redirect_uri": REDIRECT_URI, "response_type": "code", "scope": " ".join(GOOGLE_SCOPES),
    "access_type": "offline", "prompt": "consent", "state": state, "login_hint": "ucscbesa@ucsc.edu",
})
print("Using client id:", CLIENT_ID)
print("Opening:", url)
webbrowser.open(url)
with http.server.HTTPServer(("localhost", PORT), Handler) as server:
    server.handle_request()

if received.get("state") != state or "code" not in received:
    raise SystemExit(f"Google didn't sign in: {received.get('error', 'state mismatch')}")
response = requests.post("https://oauth2.googleapis.com/token", timeout=15, data={
    "client_id": CLIENT_ID, "client_secret": CLIENT_SECRET, "code": received["code"],
    "redirect_uri": REDIRECT_URI, "grant_type": "authorization_code",
})
if not response.ok:
    raise SystemExit(f"Google wouldn't swap the sign-in for a token ({response.status_code}): {response.text[:300]}")
refresh_token = response.json().get("refresh_token")
if not refresh_token:
    raise SystemExit("Google signed in but sent no refresh token. Remove this app's access at myaccount.google.com/permissions "
                     "(signed in as ucscbesa@ucsc.edu) and run this again.")
print("\nStore this with: firebase functions:secrets:set GOOGLE_TRACKING_REFRESH_TOKEN\n")
print(refresh_token)
