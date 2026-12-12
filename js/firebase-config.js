/* Firebase Configuration for Crane Lift Planner
 *
 * Replace the placeholder values below with your own Firebase project config
 * from Firebase Console -> Project settings -> Your apps -> Web app.
 *
 * loginIdDomain: Allows users to sign in with either a full email
 * (e.g. "operator@company.com") OR a short Login ID (e.g. "operator01",
 * which automatically maps to "operator01@craneplanner.local" in Firebase Auth).
 */
window.FIREBASE_CONFIG = {
  apiKey: "AIzaSyCBsetSoJRlVIH5-Z24aZkeSJqLUmxu5Pg",
  authDomain: "crane-lifting.firebaseapp.com",
  projectId: "crane-lifting",
  storageBucket: "crane-lifting.firebasestorage.app",
  messagingSenderId: "97378629200",
  appId: "1:97378629200:web:506383dcce53a924f88355"
};

window.AUTH_SETTINGS = {
  loginIdDomain: "craneplanner.local",
  bufferMinMs: 550
};
