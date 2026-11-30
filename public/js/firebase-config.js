// ─────────────────────────────────────────────────────────────
//  FIREBASE CONFIG
//  Valeurs de l'app Web du projet Firebase « mon-hitster ».
//  Le SDK est importé dans index.html (window._fbImports).
// ─────────────────────────────────────────────────────────────

const FIREBASE_CONFIG = {
  apiKey:            "AIzaSyCeAK4brNOPTLiAxW8KvP6NuIpSQK2jD-4",
  authDomain:        "mon-hitster.firebaseapp.com",
  databaseURL:       "https://mon-hitster-default-rtdb.firebaseio.com",
  projectId:         "mon-hitster",
  storageBucket:     "mon-hitster.firebasestorage.app",
  messagingSenderId: "909878454934",
  appId:             "1:909878454934:web:99ab1cd8c08bff3a1770b7"
};

let _db = null;
let _fbInit = null;

// Initialise Firebase et connecte le joueur anonymement, une seule fois.
// Renvoie une promesse qui donne true si la connexion a réussi, false sinon.
function initFirebase() {
  if (_fbInit) return _fbInit;
  _fbInit = new Promise(resolve => {
    const check = setInterval(() => {
      if (!window._fbImports) return;
      clearInterval(check);

      const { initializeApp, getDatabase, getAuth, signInAnonymously } = window._fbImports;
      const fbApp = initializeApp(FIREBASE_CONFIG);
      _db = getDatabase(fbApp);

      signInAnonymously(getAuth(fbApp))
        .then(() => {
          console.log("✓ Firebase Auth : connecté anonymement");
          resolve(true);
        })
        .catch(err => {
          // On continue quand même pour ne pas bloquer l'app,
          // mais les règles de la base risquent de refuser les accès.
          console.error("✗ Firebase Auth :", err);
          resolve(false);
        });
    }, 50);
  });
  return _fbInit;
}

// Lance cb une fois Firebase prêt.
function waitForFirebase(cb) {
  initFirebase().then(() => cb());
}

function getDb() { return _db; }
