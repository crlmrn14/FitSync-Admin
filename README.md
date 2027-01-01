# FitSync Admin · static website (HTML, CSS, JavaScript)

Same pages and design as the PHP admin, rebuilt to run in the browser so it can be hosted free on
Firebase Hosting (Spark plan). Full step-by-step guide: **FitSync-Firebase-Hosting-Guide.docx**.

## Quick deploy

Run these commands from the project root, the folder containing `firebase.json`.

    npm install -g firebase-tools
    firebase login
    firebase deploy --only hosting

Site: https://fitsync-0067.web.app

`firestore.rules` are deployed on their own, and only after the checks in **Safe deploy order** below.

## Before the first deploy (Firebase console)

1. Authentication → Sign-in method → turn on **Email/Password** and **Email link (passwordless sign-in)**.
2. Authentication → Users → add `brightfitness69@gmail.com` (owner) and `montag302@gmail.com` (front desk).
3. Authentication → Settings → Authorized domains: keep `localhost`, `fitsync-0067.web.app`, `fitsync-0067.firebaseapp.com`.
4. Each staff email must be verified, which the rules require. Follow **Safe deploy order** below.

## Safe deploy order

The rules give staff access only to a **verified** staff email. Deploying them while a staff login is
missing or not verified locks that person out of all gym data. Follow this order:

1. Firebase console → Authentication → Users: confirm that `brightfitness69@gmail.com` and
   `montag302@gmail.com` both exist and that the gym created them. If a login is missing, add it. If you do not
   recognize one, stop: do not verify it. Delete it and add it again with a new strong password.
2. Deploy the website only, so the **Verify your email** screen is live:

       firebase deploy --only hosting

3. Each staff member signs out, then signs in with their password. If **Verify your email** appears, choose
   **Send verification email**, open the link in the email, go back and choose **I opened the link**, then finish
   signing in. If it does not appear, that email is already verified.
4. Confirm that **both** staff members did step 3 and reached the dashboard. Do not continue until both have.
   (The Users list in the console does not show whether an email is verified; the sign-in screen does.)
5. Deploy the rules:

       firebase deploy --only firestore:rules

6. Each staff member opens Members and Payments to check that they load. If someone sees "Missing or insufficient
   permissions", they sign out and in again, which gets a new token and shows the verify screen if it is needed.

If both staff members are locked out, put the previous rules back: Firebase console → Firestore Database → Rules →
choose the earlier version in the history → Publish. Then start again from step 1.

## Project layout

    firebase.json           Hosting settings and legacy redirects
    .firebaserc             project fitsync-0067
    firestore.rules         member-app rules + admin-site rules (staff emails, verified, 8-hour sessions)
    firestore.indexes.json  Firestore index definitions
    apps-script/            verification email script and setup instructions
    tests/rules/            tests for firestore.rules (local emulator only)
    public/                 website files served by Firebase Hosting
      *.html                public URLs, with redirects from the old .php URLs
      js/
        main.js             entry point for signed-in pages
        login.js            sign-in entry point
        app/                page shell, routing, forms, session state and desk jobs
        pages/              page rendering, form handlers and page-specific setup
        features/           members, billing, attendance, walk-ins, equipment, notices,
                            reports and backups, appearance, and sign-in components
        ui/                 shared dialogs, toasts, menus, pagination and table search
        config.js           project ID, Web API key, staff emails, gym name and plans
        auth.js, fs.js       Firebase Authentication and Firestore clients
        util.js             shared formatting, validation and other browser helpers
      styles/               base and theme styles, layouts, components and page styles
      assets/               logo, backgrounds, and the face recognition library and models

To change an existing screen, start with its module in `public/js/pages/`. Put rules or data
operations shared by multiple screens in the corresponding module under `public/js/features/`.
For a new staff screen, add its HTML file and page module, register its key in
`public/js/app/page-requests.js`, and add a menu entry in `public/js/app/shell.js` if needed.

## Roles

The website shows two roles. In the code they are still `admin` and `staff`.

- **Owner** (`admin`): everything, including reports, accounts and appearance.
- **Front desk** (`staff`): adds and edits members, checks people in and out, sells walk-in passes, takes payments.
  `firestore.rules` does not let the front desk void or delete payments, change an amount, open or close the gym or
  change its capacity, delete check-ins or walk-ins, or change a member's `accountStatus`, `email`, `memberId` or `role`.

The front desk can press **Ask the owner to void** on a payment and give a reason (`void_req_by`, `void_req_at`,
`void_req_reason`). The owner sees these first on the Payments page and chooses **Void** or **Dismiss**.

## Testing the rules

Needs Node.js 22 or higher, Java JDK 25 or higher, and firebase-tools. The tests use the local Firestore emulator with a
`demo-` project, so they never touch the live database. Run them after every change to `firestore.rules`, before deploying:

    cd tests/rules
    npm install
    npm test

## Staff emails

Change them in **both** `public/js/config.js` (`admin_emails`) and the two lists at the top of
`firestore.rules` (`isStaff`, `isAdmin`), and in the `loginApprovals` rule. Then follow **Safe deploy order**: a new staff
email also needs its own login and must be verified before the rules are deployed.

## Known limit

The 6-digit code is checked only in the browser, so the rules cannot see it. A person who has a staff password
can reach the database without the code, as long as that staff email is verified. The rules check only the staff
email, that it is verified, and that the sign-in is less than 8 hours old. Keep both staff passwords strong and
private, and change a password right away if someone else may know it.

## Differences from the PHP version

- Sign-in: password, then a 6-digit code by email, a Tap Yes email or a passkey (trusted devices skip this step for 30 days).
  A staff email that is not verified yet must be verified right after the password.
- Accounts: profile edits and Active/Disabled only. Email, password and login removal: Firebase console.
- Notices go to the member app's inbox (`notifications/{uid}/items`), no phone push.
- Reminders and the nightly backup run while the site is open at the desk (no cron).
- Backups are stored in Firestore (`backups`, `backupParts`). PHP-era backup files stay in the old `backups` folder.
- `api_confirm.php` is gone. Confirm app payments on the App payments page.
