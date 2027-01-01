FitSync Admin - verification code mailer (free, no server)

The website cannot send email by itself, so this small Google Apps Script sends, from
brightfitness69@gmail.com and with the same design as the PHP version:
  - the 6-digit verification code ("Get a verification code"), and
  - the "Tap Yes" approval email with its Yes / No page ("Tap Yes on the device your recovery email is signed into").
No Firebase email limits apply.

S1  In Chrome, sign in to Google as brightfitness69@gmail.com. Open https://script.google.com
    and click "New project". Name it "FitSync code mailer".
S2  Delete everything in Code.gs, paste the whole Code.gs file from this folder, and press Save.
S3  In the function list at the top choose "testSend" and press Run. Google asks for permission:
    Review permissions > choose the account > Advanced > Go to FitSync code mailer > Allow.
    A test email arrives in brightfitness69@gmail.com.
S4  Deploy > New deployment > gear icon > "Web app".
       Execute as:      Me (brightfitness69@gmail.com)
       Who has access:  Anyone
    Press Deploy and copy the "Web app URL" (ends with /exec).
S5  Open public/js/config.js and paste it:   mailer_url: 'https://script.google.com/macros/s/..../exec',
S6  From the folder containing firebase.json, run   firebase deploy --only hosting,firestore:rules

Recovery emails: RECOVERY in Code.gs says where "Tap Yes on the device your recovery email is signed into" goes for each
login. Use an email only that person can open. Never use the front desk's email for the owner. An empty '' turns the
option off for that login; the code, Tap Yes and passkey options still work.

Updating the script (new Code.gs, or changing STAFF): paste the new code, Save, then
Deploy > Manage deployments > edit (pencil) > Version: New version > Deploy. The URL stays the same,
so config.js does not change.

Gmail allows about 100 emails a day from a script on a free account - plenty for sign-in codes.
