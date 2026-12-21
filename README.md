# BESA Trainer

This site is meant to help Baskin Engineer Student Ambassadors keep up to date on the job. This may include duties such as:
 * Memorize the tour script and give tours.
 * Answer questions from parents and students.

 # Getting started:
Run this in Git:

```
git init
git remote add origin <URL>
git pull origin main
```

# Getting the backend running:

Go to the firebase console. Make sure you are signed in using the ucscbesa email. On the Nav bar:
1. Settings>Service Accounts>Generate new private key
2. Save the file as serviceAccountKey.json
3. Store this file in besa-api

Run this in the terminal to create a new environment (windows):
```
py -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
cd ..\besa-trainer
npm install
```

# create two setting files
Create besa-trainer/.env.local
* You can get the values needed to proceeed in the firebase console > settings > General > SDK setup and configuration
```
VITE_FIREBASE_API_KEY=
VITE_FIREBASE_AUTH_DOMAIN=
VITE_FIREBASE_PROJECT_ID=
VITE_FIREBASE_STORAGE_BUCKET=
VITE_FIREBASE_MESSAGING_SENDER_ID=
VITE_FIREBASE_APP_ID=
```

Create besa-api/.env.local
* set `GEMINI_API_KEY=` by going to google studio AI. You will have to be signed into a seperate google account that has access to this app. 