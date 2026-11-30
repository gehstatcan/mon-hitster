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
let _auth = null;
let _uid = null;     // identifiant de connexion (utilisé par les règles de la base)
let _fbInit = null;

// Initialise Firebase une seule fois. Si une connexion existe déjà
// (anonyme ou Google, gardée par le navigateur), on la reprend ;
// sinon on connecte le joueur anonymement.
// Renvoie une promesse qui donne true si la connexion a réussi, false sinon.
function initFirebase() {
  if (_fbInit) return _fbInit;
  _fbInit = new Promise(resolve => {
    const check = setInterval(() => {
      if (!window._fbImports) return;
      clearInterval(check);

      const { initializeApp, getDatabase, getAuth, signInAnonymously, onAuthStateChanged } = window._fbImports;
      const fbApp = initializeApp(FIREBASE_CONFIG);
      _db = getDatabase(fbApp);
      _auth = getAuth(fbApp);

      // Premier avis de l'état de connexion = connexion gardée par le navigateur (ou aucune)
      const stop = onAuthStateChanged(_auth, user => {
        stop();
        if (user) {
          _uid = user.uid;
          console.log(`✓ Firebase Auth : connexion reprise (${user.isAnonymous ? 'anonyme' : 'Google'})`);
          resolve(true);
          return;
        }
        signInAnonymously(_auth)
          .then(cred => {
            _uid = cred.user.uid;
            console.log("✓ Firebase Auth : connecté anonymement");
            resolve(true);
          })
          .catch(err => {
            // On continue quand même pour ne pas bloquer l'app,
            // mais les règles de la base risquent de refuser les accès.
            console.error("✗ Firebase Auth :", err);
            resolve(false);
          });
      });
    }, 50);
  });
  return _fbInit;
}

// ── Connexion administrateur (Google) ──
// Seuls les comptes listés dans /admins/<uid> = true (ajoutés à la main
// dans la console Firebase) peuvent modifier la banque de chansons.

async function signInAdmin() {
  await initFirebase();
  const { GoogleAuthProvider, signInWithPopup } = window._fbImports;
  const cred = await signInWithPopup(_auth, new GoogleAuthProvider());
  _uid = cred.user.uid;
  return cred.user;
}

async function signOutAdmin() {
  await initFirebase();
  const { signOut, signInAnonymously } = window._fbImports;
  await signOut(_auth);
  const cred = await signInAnonymously(_auth);
  _uid = cred.user.uid;
}

// Renvoie { signedInWithGoogle, isAdmin, uid, name }
async function getAdminStatus() {
  await initFirebase();
  const user = _auth.currentUser;
  const status = { signedInWithGoogle: !!user && !user.isAnonymous, isAdmin: false, uid: _uid, name: user?.displayName || '' };
  if (!status.signedInWithGoogle) return status;
  try {
    const { ref, get } = window._fbImports;
    const snap = await get(ref(_db, 'admins/' + _uid));
    status.isAdmin = snap.val() === true;
  } catch (e) {
    console.warn('Lecture de /admins impossible :', e.message);
  }
  return status;
}

// Lance cb une fois Firebase prêt.
function waitForFirebase(cb) {
  initFirebase().then(() => cb());
}

function getDb() { return _db; }
function getUid() { return _uid; }
