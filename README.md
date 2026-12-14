# FitSync Admin · static website (HTML, CSS, JavaScript)

Same pages and design as the PHP admin, rebuilt to run in the browser so it can be hosted free on
Firebase Hosting (Spark plan). Full step-by-step guide: **FitSync-Firebase-Hosting-Guide.docx**.

## Quick deploy

Run these commands from the project root, the folder containing `firebase.json`.

    npm install -g firebase-tools
    firebase login
    firebase deploy --only hosting,firestore:rules

Site: https://fitsync-0067.web.app

## Before the first deploy (Firebase console)

1. Authentication → Sign-in method → turn on **Email/Password** and **Email link (passwordless sign-in)**.
2. Authentication → Users → add `brightfitness69@gmail.com` (admin) and `montag302@gmail.com` (front desk).
3. Authentication → Settings → Authorized domains: keep `localhost`, `fitsync-0067.web.app`, `fitsync-0067.firebaseapp.com`.
4. Each staff member signs in once with the emailed link (this verifies the email, which the rules require).

## Project layout

    firebase.json           Hosting settings and legacy redirects
    .firebaserc             project fitsync-0067
    firestore.rules         member-app rules + admin-site rules (staff emails, verified, 8-hour sessions)
    firestore.indexes.json  Firestore index definitions
    apps-script/            verification email script and setup instructions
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

## Staff emails

Change them in **both** `public/js/config.js` (`admin_emails`) and the two lists at the top of
`firestore.rules`, then deploy again.

## Differences from the PHP version

- Sign-in: password, then a sign-in link by email (trusted devices skip it for 30 days).
- Accounts: profile edits and Active/Disabled only. Email, password and login removal: Firebase console.
- Notices go to the member app's inbox (`notifications/{uid}/items`), no phone push.
- Reminders and the nightly backup run while the site is open at the desk (no cron).
- Backups are stored in Firestore (`backups`, `backupParts`). PHP-era backup files stay in the old `backups` folder.
- `api_confirm.php` is gone. Confirm app payments on the App payments page.
