// ─────────────────────────────────────────────────────────────
//  FIREBASE CONFIG
//  1. Va sur https://console.firebase.google.com
//  2. Crée un projet → Ajouter une app Web
//  3. Copie les valeurs firebaseConfig ici
//  4. Active Realtime Database (mode test pour commencer)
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
let _fbReady = false;

function waitForFirebase(cb) {
  if (_fbReady) { cb(); return; }
  const check = setInterval(() => {
    if (window._fbImports) {
      clearInterval(check);
      
      // AJOUT : on extrait getAuth et signInAnonymously
      const { initializeApp, getDatabase, getAuth, signInAnonymously } = window._fbImports;
      
      const fbApp = initializeApp(FIREBASE_CONFIG);
      _db = getDatabase(fbApp);
      
      // AJOUT : Initialisation de l'Auth et connexion immédiate
      const auth = getAuth(fbApp);
      signInAnonymously(auth)
        .then(() => {
          console.log("✓ Firebase Auth : Connecté anonymement");
          _fbReady = true;
          cb();
        })
        .catch((err) => {
          console.error("✗ Firebase Auth Error:", err);
          // On lance quand même le callback pour ne pas bloquer l'app, 
          // mais les règles Database risquent de rejeter les accès.
          _fbReady = true; 
          cb();
        });
    }
  }, 50);
}

function getDb() { return _db; }
