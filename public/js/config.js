// FitSync Admin - settings (the browser version of the old config.php).
// Nothing secret lives here: a Firebase Web API key only identifies the project. What each login may do is decided by
// Firebase Authentication + firestore.rules (keep the staff list there and here the same).
// There is NO service-account key and NO mail password in this website any more.

export const CONFIG = {
  // Firebase project (Project settings > General > Your apps / Web API key)
  projectId: 'fitsync-0067',
  apiKey: 'AIzaSyDOM58tTODawzKJ5iesgfAN8l5eOJfSpkU',
  // firestoreDatabase: '(default)',      // only if you created a named Firestore database

  // Who may sign in, and their role. MUST match the list in firestore.rules (function staffRole).
  //   'admin' = everything (delete members, capacity, open/close, broadcasts, reports, accounts, appearance)
  //   'staff' = front desk (members, check-ins, walk-ins, payments, notices to one member)
  admin_emails: {
    'brightfitness69@gmail.com': 'admin',
    'montag302@gmail.com': 'staff',
    'brightfitness69+test@gmail.com': 'staff',              // TEST account (emails arrive in brightfitness69's inbox). Remove after testing.
  },

  // ---- sign-in ----
  session_idle_minutes: 30,   // sign out after this much inactivity
  session_max_hours: 8,       // hard limit even if active (firestore.rules enforces the same limit)
  twofa_enabled: true,        // password + a 6-digit verification code sent to the staff email
  twofa_trust_days: 30,       // "Trust this device": no code on this browser for this many days

  // The verification code email is sent by a small Google Apps Script that runs on the gym's Gmail
  // (free, sends from brightfitness69@gmail.com with the same email design as before).
  // Paste its Web app URL here (see apps-script/README.txt). Until it is filled in, the code is shown
  // on the screen when the site runs on localhost (testing only) and email codes do not work online.
  mailer_url: 'https://script.google.com/macros/s/AKfycbyDyCI03l5ya3EP4p-c3BPoF63fv_zFaTjxiDFoYYYEnBJqq-ZNx5WVxyL25bmpbsjpcA/exec',             // e.g. 'https://script.google.com/macros/s/AKfy.../exec'


  gym_name: 'Bright Fitness',
  gym_area: 'Main Floor',
  timezone: 'Asia/Manila',

  // Fallback only: membership plans come from the Gym rates on the Rates page.
  plans: ['Monthly Pass', 'Quarterly Pass', 'Annual Pass', 'Day Pass'],

  // ---- optional (same meaning as before) ----
  // scan_cooldown_seconds: 15,
  // qr_require_live: true,
  // walkin_max_group: 10,
  // walkin_stop_at_closing: false,
  // face_enabled: true, face_auto: true, face_require_consent: true, face_threshold: 0.45, face_margin: 0.06,
  // backup_keep_days: 30,

  // ---- local testing only (leave unset on the live site) ----
  // firestoreEndpoint: 'http://127.0.0.1:8099',
  // authEndpoint: 'http://127.0.0.1:8099/idtk',
  // tokenEndpoint: 'http://127.0.0.1:8099/securetoken',
};

/** cfg('gym_name') like the PHP site. */
export function cfg(k) { return CONFIG[k] === undefined ? null : CONFIG[k]; }
