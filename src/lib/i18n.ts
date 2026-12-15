import { createContext, useContext } from "react";
import { en2, hi2, kn2 } from "./i18n2";
import { en3, hi3, kn3 } from "./i18n3";
import { en4, hi4, kn4 } from "./i18n4";
import { en5, hi5, kn5 } from "./i18n5";
import { en6, hi6, kn6 } from "./i18n6";
import { en7, hi7, kn7 } from "./i18n7";
import { en8, hi8, kn8 } from "./i18n8";
import { en9, hi9, kn9 } from "./i18n9";
import { en10, hi10, kn10 } from "./i18n10";
import { en11, hi11, kn11 } from "./i18n11";
import { en12, hi12, kn12 } from "./i18n12";
import { en13, hi13, kn13 } from "./i18n13";
import { en14, hi14, kn14 } from "./i18n14";
import { en15, hi15, kn15 } from "./i18n15";
import { en16, hi16, kn16 } from "./i18n16";
import { en17, hi17, kn17 } from "./i18n17";
import { en18, hi18, kn18 } from "./i18n18";
import { en19, hi19, kn19 } from "./i18n19";
import { en20, hi20, kn20 } from "./i18n20";
import { en21, hi21, kn21 } from "./i18n21";
import type { L } from "./types";

export type Lang = "en" | "hi" | "kn";
export const LANGS: { code: Lang; label: string }[] = [
  { code: "en", label: "English" },
  { code: "hi", label: "हिन्दी" },
  { code: "kn", label: "ಕನ್ನಡ" },
];

type Dict = Record<string, string>;

const en: Dict = {
  "nav.services": "Services",
  "nav.how": "How it works",
  "nav.login": "Login",
  "nav.logout": "Logout",
  "nav.dashboard": "My dashboard",
  "nav.profile": "Profile",
  "theme.toggle": "Toggle dark mode",
  "lang.label": "Language",

  "hero.badge": "Smarter public services, built for you",
  "hero.title1": "Skip the Queue.",
  "hero.title2": "Get Your Service Done.",
  "hero.sub":
    "Know what you need, apply online, and arrive exactly when it's your turn. One secure place for every government service.",
  "hero.searchPlaceholder": "What service are you looking for?",
  "hero.search": "Search",
  "hero.book": "Book a Slot",
  "hero.check": "Check Documents",

  "how.title": "How it works",
  "how.1.t": "Check what you need",
  "how.1.d": "See the exact documents required for your service before you leave home.",
  "how.2.t": "Apply and upload online",
  "how.2.d": "Fill the form and upload your documents from your phone or computer.",
  "how.3.t": "Book a slot, skip the queue",
  "how.3.d": "Get a token and arrive when it is your turn.",

  "auth.loginTitle": "Welcome back",
  "auth.loginSub": "Log in to book slots and track your applications.",
  "auth.registerTitle": "Create your account",
  "auth.registerSub": "It takes a minute. We will verify your email with a code.",
  "auth.name": "Full name",
  "auth.email": "Email",
  "auth.phone": "Mobile number (10 digits)",
  "auth.password": "Password",
  "auth.passwordHint": "At least 8 characters with a number.",
  "auth.newPassword": "New password",
  "auth.login": "Log in",
  "auth.register": "Create account",
  "auth.noAccount": "New here?",
  "auth.haveAccount": "Already have an account?",
  "auth.forgot": "Forgot password?",
  "auth.forgotTitle": "Reset your password",
  "auth.forgotSub": "Enter your email. We will send a 6-digit code.",
  "auth.sendCode": "Send code",
  "auth.reset": "Reset password",
  "auth.backToLogin": "Back to login",
  "auth.showPassword": "Show password",
  "auth.hidePassword": "Hide password",

  "otp.title": "Enter the 6-digit code",
  "otp.sub": "We sent a code to {email}. It expires in 5 minutes.",
  "otp.code": "Verification code",
  "otp.verify": "Verify",
  "otp.resend": "Resend code",
  "otp.resendIn": "Resend in {s}s",
  "otp.sent": "A new code was sent.",

  "inbox.title": "Demo inbox",
  "inbox.demoOnly": "Demo only. Replaced by real SMS/email later.",
  "inbox.empty": "No messages yet.",
  "inbox.clear": "Clear",
  "inbox.toggle": "Demo inbox",
  "inbox.code": "Your code is {code}",

  "dash.title": "My dashboard",
  "dash.welcome": "Hello, {name}",
  "dash.noToken": "No active token",
  "dash.noTokenSub": "Book a slot to get one.",
  "dash.book": "Book a Slot",
  "dash.token": "TOKEN",
  "nav.menu": "Menu",

  "profile.title": "My profile",
  "profile.save": "Save changes",
  "profile.saved": "Profile updated.",
  "profile.emailLocked": "Email cannot be changed.",


  "common.loading": "Loading…",
  "common.close": "Close",
  "foot.text": "Q-Tech — a demo project. Data is stored only in your browser.",
  "dev.reset": "Reset demo data",
  "dev.resetDone": "Demo data cleared.",

  "toast.welcome": "Welcome, {name}!",
  "toast.loggedOut": "You have been logged out.",
  "toast.verified": "Account verified.",
  "toast.passwordReset": "Password changed. Please log in.",

  "err.email_invalid": "Enter a valid email address.",
  "err.phone_invalid": "Enter a 10-digit mobile number.",
  "err.password_weak": "Password needs at least 8 characters and a number.",
  "err.name_required": "Enter your full name.",
  "err.required": "This field is required.",
  "err.not_logged_in": "Please log in first.",
  "err.forbidden": "You are not allowed to do this.",
  "err.email_taken": "An account with this email already exists.",
  "err.otp_none": "No code found. Request a new one.",
  "err.otp_expired": "This code has expired. Request a new one.",
  "err.otp_locked": "Too many wrong attempts. Request a new code.",
  "err.otp_wrong": "Wrong code. {left} attempt(s) left.",
  "err.otp_wait": "Please wait {s} seconds before requesting a new code.",
  "err.otp_format": "The code must be 6 digits.",
  "err.no_account": "No account found for this email.",
  "err.invalid_credentials": "Wrong email or password.",
  "err.locked": "Too many failed attempts. Try again in {m} minute(s).",
  "err.not_verified": "Please verify your email first.",
  "err.unknown": "Something went wrong. Please try again.",
};

const hi: Dict = {
  "nav.services": "सेवाएँ",
  "nav.how": "यह कैसे काम करता है",
  "nav.login": "लॉगिन",
  "nav.logout": "लॉग आउट",
  "nav.dashboard": "मेरा डैशबोर्ड",
  "nav.profile": "प्रोफ़ाइल",
  "theme.toggle": "डार्क मोड बदलें",
  "lang.label": "भाषा",

  "hero.badge": "आपके लिए बनी स्मार्ट सार्वजनिक सेवाएँ",
  "hero.title1": "कतार से बचें।",
  "hero.title2": "अपना काम पूरा करवाएँ।",
  "hero.sub":
    "जानें क्या चाहिए, ऑनलाइन आवेदन करें और ठीक अपनी बारी पर पहुँचें। हर सरकारी सेवा के लिए एक सुरक्षित जगह।",
  "hero.searchPlaceholder": "आप कौन सी सेवा ढूँढ रहे हैं?",
  "hero.search": "खोजें",
  "hero.book": "स्लॉट बुक करें",
  "hero.check": "दस्तावेज़ जाँचें",

  "how.title": "यह कैसे काम करता है",
  "how.1.t": "जानें क्या चाहिए",
  "how.1.d": "घर से निकलने से पहले अपनी सेवा के लिए ज़रूरी दस्तावेज़ देखें।",
  "how.2.t": "ऑनलाइन आवेदन करें और अपलोड करें",
  "how.2.d": "फ़ॉर्म भरें और अपने फ़ोन या कंप्यूटर से दस्तावेज़ अपलोड करें।",
  "how.3.t": "स्लॉट बुक करें, कतार से बचें",
  "how.3.d": "टोकन पाएँ और अपनी बारी आने पर पहुँचें।",

  "auth.loginTitle": "वापसी पर स्वागत है",
  "auth.loginSub": "स्लॉट बुक करने और आवेदन ट्रैक करने के लिए लॉग इन करें।",
  "auth.registerTitle": "अपना खाता बनाएँ",
  "auth.registerSub": "इसमें बस एक मिनट लगेगा। हम कोड से आपका ईमेल सत्यापित करेंगे।",
  "auth.name": "पूरा नाम",
  "auth.email": "ईमेल",
  "auth.phone": "मोबाइल नंबर (10 अंक)",
  "auth.password": "पासवर्ड",
  "auth.passwordHint": "कम से कम 8 अक्षर और एक अंक।",
  "auth.newPassword": "नया पासवर्ड",
  "auth.login": "लॉग इन करें",
  "auth.register": "खाता बनाएँ",
  "auth.noAccount": "नए हैं?",
  "auth.haveAccount": "पहले से खाता है?",
  "auth.forgot": "पासवर्ड भूल गए?",
  "auth.forgotTitle": "पासवर्ड रीसेट करें",
  "auth.forgotSub": "अपना ईमेल दर्ज करें। हम 6 अंकों का कोड भेजेंगे।",
  "auth.sendCode": "कोड भेजें",
  "auth.reset": "पासवर्ड रीसेट करें",
  "auth.backToLogin": "लॉगिन पर वापस जाएँ",
  "auth.showPassword": "पासवर्ड दिखाएँ",
  "auth.hidePassword": "पासवर्ड छिपाएँ",

  "otp.title": "6 अंकों का कोड दर्ज करें",
  "otp.sub": "हमने {email} पर कोड भेजा है। यह 5 मिनट में समाप्त हो जाएगा।",
  "otp.code": "सत्यापन कोड",
  "otp.verify": "सत्यापित करें",
  "otp.resend": "कोड दोबारा भेजें",
  "otp.resendIn": "{s} सेकंड में दोबारा भेजें",
  "otp.sent": "नया कोड भेज दिया गया है।",

  "inbox.title": "डेमो इनबॉक्स",
  "inbox.demoOnly": "केवल डेमो। बाद में असली SMS/ईमेल से बदला जाएगा।",
  "inbox.empty": "अभी कोई संदेश नहीं।",
  "inbox.clear": "साफ़ करें",
  "inbox.toggle": "डेमो इनबॉक्स",
  "inbox.code": "आपका कोड {code} है",

  "dash.title": "मेरा डैशबोर्ड",
  "dash.welcome": "नमस्ते, {name}",
  "dash.noToken": "कोई सक्रिय टोकन नहीं",
  "dash.noTokenSub": "टोकन पाने के लिए स्लॉट बुक करें।",
  "dash.book": "स्लॉट बुक करें",
  "dash.token": "टोकन",
  "nav.menu": "मेनू",

  "profile.title": "मेरी प्रोफ़ाइल",
  "profile.save": "बदलाव सहेजें",
  "profile.saved": "प्रोफ़ाइल अपडेट हो गई।",
  "profile.emailLocked": "ईमेल बदला नहीं जा सकता।",


  "common.loading": "लोड हो रहा है…",
  "common.close": "बंद करें",
  "foot.text": "Q-Tech — एक डेमो प्रोजेक्ट। डेटा केवल आपके ब्राउज़र में सहेजा जाता है।",
  "dev.reset": "डेमो डेटा रीसेट करें",
  "dev.resetDone": "डेमो डेटा साफ़ हो गया।",

  "toast.welcome": "स्वागत है, {name}!",
  "toast.loggedOut": "आप लॉग आउट हो गए हैं।",
  "toast.verified": "खाता सत्यापित हो गया।",
  "toast.passwordReset": "पासवर्ड बदल गया। कृपया लॉग इन करें।",

  "err.email_invalid": "सही ईमेल पता दर्ज करें।",
  "err.phone_invalid": "10 अंकों का मोबाइल नंबर दर्ज करें।",
  "err.password_weak": "पासवर्ड में कम से कम 8 अक्षर और एक अंक होना चाहिए।",
  "err.name_required": "अपना पूरा नाम दर्ज करें।",
  "err.required": "यह फ़ील्ड आवश्यक है।",
  "err.not_logged_in": "कृपया पहले लॉग इन करें।",
  "err.forbidden": "आपको यह करने की अनुमति नहीं है।",
  "err.email_taken": "इस ईमेल से खाता पहले से मौजूद है।",
  "err.otp_none": "कोई कोड नहीं मिला। नया कोड माँगें।",
  "err.otp_expired": "यह कोड समाप्त हो गया है। नया कोड माँगें।",
  "err.otp_locked": "बहुत ज़्यादा गलत प्रयास। नया कोड माँगें।",
  "err.otp_wrong": "गलत कोड। {left} प्रयास बचे हैं।",
  "err.otp_wait": "नया कोड माँगने से पहले {s} सेकंड प्रतीक्षा करें।",
  "err.otp_format": "कोड 6 अंकों का होना चाहिए।",
  "err.no_account": "इस ईमेल के लिए कोई खाता नहीं मिला।",
  "err.invalid_credentials": "ईमेल या पासवर्ड गलत है।",
  "err.locked": "बहुत ज़्यादा असफल प्रयास। {m} मिनट बाद फिर कोशिश करें।",
  "err.not_verified": "कृपया पहले अपना ईमेल सत्यापित करें।",
  "err.unknown": "कुछ गलत हो गया। कृपया फिर कोशिश करें।",
};

const kn: Dict = {
  "nav.services": "ಸೇವೆಗಳು",
  "nav.how": "ಇದು ಹೇಗೆ ಕೆಲಸ ಮಾಡುತ್ತದೆ",
  "nav.login": "ಲಾಗಿನ್",
  "nav.logout": "ಲಾಗ್ ಔಟ್",
  "nav.dashboard": "ನನ್ನ ಡ್ಯಾಶ್‌ಬೋರ್ಡ್",
  "nav.profile": "ಪ್ರೊಫೈಲ್",
  "theme.toggle": "ಡಾರ್ಕ್ ಮೋಡ್ ಬದಲಿಸಿ",
  "lang.label": "ಭಾಷೆ",

  "hero.badge": "ನಿಮಗಾಗಿ ರೂಪಿಸಿದ ಸ್ಮಾರ್ಟ್ ಸಾರ್ವಜನಿಕ ಸೇವೆಗಳು",
  "hero.title1": "ಸಾಲಿನಿಂದ ಮುಕ್ತರಾಗಿ.",
  "hero.title2": "ನಿಮ್ಮ ಕೆಲಸ ಮುಗಿಸಿ.",
  "hero.sub":
    "ನಿಮಗೆ ಏನು ಬೇಕು ಎಂದು ತಿಳಿಯಿರಿ, ಆನ್‌ಲೈನ್‌ನಲ್ಲಿ ಅರ್ಜಿ ಸಲ್ಲಿಸಿ ಮತ್ತು ನಿಮ್ಮ ಸರದಿಗೆ ಸರಿಯಾಗಿ ಬನ್ನಿ. ಎಲ್ಲಾ ಸರ್ಕಾರಿ ಸೇವೆಗಳಿಗೆ ಒಂದೇ ಸುರಕ್ಷಿತ ಸ್ಥಳ.",
  "hero.searchPlaceholder": "ನೀವು ಯಾವ ಸೇವೆಯನ್ನು ಹುಡುಕುತ್ತಿದ್ದೀರಿ?",
  "hero.search": "ಹುಡುಕಿ",
  "hero.book": "ಸ್ಲಾಟ್ ಬುಕ್ ಮಾಡಿ",
  "hero.check": "ದಾಖಲೆಗಳನ್ನು ಪರಿಶೀಲಿಸಿ",

  "how.title": "ಇದು ಹೇಗೆ ಕೆಲಸ ಮಾಡುತ್ತದೆ",
  "how.1.t": "ನಿಮಗೆ ಏನು ಬೇಕು ಎಂದು ನೋಡಿ",
  "how.1.d": "ಮನೆಯಿಂದ ಹೊರಡುವ ಮುನ್ನ ನಿಮ್ಮ ಸೇವೆಗೆ ಬೇಕಾದ ದಾಖಲೆಗಳನ್ನು ನೋಡಿ.",
  "how.2.t": "ಆನ್‌ಲೈನ್‌ನಲ್ಲಿ ಅರ್ಜಿ ಸಲ್ಲಿಸಿ ಮತ್ತು ಅಪ್‌ಲೋಡ್ ಮಾಡಿ",
  "how.2.d": "ಫಾರ್ಮ್ ತುಂಬಿ ಮತ್ತು ನಿಮ್ಮ ಫೋನ್ ಅಥವಾ ಕಂಪ್ಯೂಟರ್‌ನಿಂದ ದಾಖಲೆಗಳನ್ನು ಅಪ್‌ಲೋಡ್ ಮಾಡಿ.",
  "how.3.t": "ಸ್ಲಾಟ್ ಬುಕ್ ಮಾಡಿ, ಸಾಲು ತಪ್ಪಿಸಿ",
  "how.3.d": "ಟೋಕನ್ ಪಡೆಯಿರಿ ಮತ್ತು ನಿಮ್ಮ ಸರದಿ ಬಂದಾಗ ಬನ್ನಿ.",

  "auth.loginTitle": "ಮರಳಿ ಸ್ವಾಗತ",
  "auth.loginSub": "ಸ್ಲಾಟ್ ಬುಕ್ ಮಾಡಲು ಮತ್ತು ಅರ್ಜಿಗಳನ್ನು ಟ್ರ್ಯಾಕ್ ಮಾಡಲು ಲಾಗಿನ್ ಮಾಡಿ.",
  "auth.registerTitle": "ನಿಮ್ಮ ಖಾತೆ ರಚಿಸಿ",
  "auth.registerSub": "ಇದಕ್ಕೆ ಒಂದು ನಿಮಿಷ ಸಾಕು. ಕೋಡ್ ಮೂಲಕ ನಿಮ್ಮ ಇಮೇಲ್ ಪರಿಶೀಲಿಸುತ್ತೇವೆ.",
  "auth.name": "ಪೂರ್ಣ ಹೆಸರು",
  "auth.email": "ಇಮೇಲ್",
  "auth.phone": "ಮೊಬೈಲ್ ಸಂಖ್ಯೆ (10 ಅಂಕೆಗಳು)",
  "auth.password": "ಪಾಸ್‌ವರ್ಡ್",
  "auth.passwordHint": "ಕನಿಷ್ಠ 8 ಅಕ್ಷರಗಳು ಮತ್ತು ಒಂದು ಅಂಕೆ.",
  "auth.newPassword": "ಹೊಸ ಪಾಸ್‌ವರ್ಡ್",
  "auth.login": "ಲಾಗಿನ್ ಮಾಡಿ",
  "auth.register": "ಖಾತೆ ರಚಿಸಿ",
  "auth.noAccount": "ಹೊಸಬರೇ?",
  "auth.haveAccount": "ಈಗಾಗಲೇ ಖಾತೆ ಇದೆಯೇ?",
  "auth.forgot": "ಪಾಸ್‌ವರ್ಡ್ ಮರೆತಿರಾ?",
  "auth.forgotTitle": "ಪಾಸ್‌ವರ್ಡ್ ಮರುಹೊಂದಿಸಿ",
  "auth.forgotSub": "ನಿಮ್ಮ ಇಮೇಲ್ ನಮೂದಿಸಿ. ನಾವು 6 ಅಂಕೆಗಳ ಕೋಡ್ ಕಳುಹಿಸುತ್ತೇವೆ.",
  "auth.sendCode": "ಕೋಡ್ ಕಳುಹಿಸಿ",
  "auth.reset": "ಪಾಸ್‌ವರ್ಡ್ ಮರುಹೊಂದಿಸಿ",
  "auth.backToLogin": "ಲಾಗಿನ್‌ಗೆ ಹಿಂತಿರುಗಿ",
  "auth.showPassword": "ಪಾಸ್‌ವರ್ಡ್ ತೋರಿಸಿ",
  "auth.hidePassword": "ಪಾಸ್‌ವರ್ಡ್ ಮರೆಮಾಡಿ",

  "otp.title": "6 ಅಂಕೆಗಳ ಕೋಡ್ ನಮೂದಿಸಿ",
  "otp.sub": "ನಾವು {email} ಗೆ ಕೋಡ್ ಕಳುಹಿಸಿದ್ದೇವೆ. ಇದು 5 ನಿಮಿಷಗಳಲ್ಲಿ ಮುಗಿಯುತ್ತದೆ.",
  "otp.code": "ಪರಿಶೀಲನೆ ಕೋಡ್",
  "otp.verify": "ಪರಿಶೀಲಿಸಿ",
  "otp.resend": "ಕೋಡ್ ಮತ್ತೆ ಕಳುಹಿಸಿ",
  "otp.resendIn": "{s} ಸೆಕೆಂಡುಗಳಲ್ಲಿ ಮತ್ತೆ ಕಳುಹಿಸಿ",
  "otp.sent": "ಹೊಸ ಕೋಡ್ ಕಳುಹಿಸಲಾಗಿದೆ.",

  "inbox.title": "ಡೆಮೊ ಇನ್‌ಬಾಕ್ಸ್",
  "inbox.demoOnly": "ಕೇವಲ ಡೆಮೊ. ನಂತರ ನಿಜವಾದ SMS/ಇಮೇಲ್‌ನಿಂದ ಬದಲಾಗುತ್ತದೆ.",
  "inbox.empty": "ಇನ್ನೂ ಸಂದೇಶಗಳಿಲ್ಲ.",
  "inbox.clear": "ತೆರವುಗೊಳಿಸಿ",
  "inbox.toggle": "ಡೆಮೊ ಇನ್‌ಬಾಕ್ಸ್",
  "inbox.code": "ನಿಮ್ಮ ಕೋಡ್ {code}",

  "dash.title": "ನನ್ನ ಡ್ಯಾಶ್‌ಬೋರ್ಡ್",
  "dash.welcome": "ನಮಸ್ಕಾರ, {name}",
  "dash.noToken": "ಸಕ್ರಿಯ ಟೋಕನ್ ಇಲ್ಲ",
  "dash.noTokenSub": "ಟೋಕನ್ ಪಡೆಯಲು ಸ್ಲಾಟ್ ಬುಕ್ ಮಾಡಿ.",
  "dash.book": "ಸ್ಲಾಟ್ ಬುಕ್ ಮಾಡಿ",
  "dash.token": "ಟೋಕನ್",
  "nav.menu": "ಮೆನು",

  "profile.title": "ನನ್ನ ಪ್ರೊಫೈಲ್",
  "profile.save": "ಬದಲಾವಣೆಗಳನ್ನು ಉಳಿಸಿ",
  "profile.saved": "ಪ್ರೊಫೈಲ್ ನವೀಕರಿಸಲಾಗಿದೆ.",
  "profile.emailLocked": "ಇಮೇಲ್ ಬದಲಾಯಿಸಲು ಸಾಧ್ಯವಿಲ್ಲ.",


  "common.loading": "ಲೋಡ್ ಆಗುತ್ತಿದೆ…",
  "common.close": "ಮುಚ್ಚಿ",
  "foot.text": "Q-Tech — ಒಂದು ಡೆಮೊ ಪ್ರಾಜೆಕ್ಟ್. ಡೇಟಾ ನಿಮ್ಮ ಬ್ರೌಸರ್‌ನಲ್ಲಿ ಮಾತ್ರ ಸಂಗ್ರಹವಾಗುತ್ತದೆ.",
  "dev.reset": "ಡೆಮೊ ಡೇಟಾ ಮರುಹೊಂದಿಸಿ",
  "dev.resetDone": "ಡೆಮೊ ಡೇಟಾ ತೆರವುಗೊಳಿಸಲಾಗಿದೆ.",

  "toast.welcome": "ಸ್ವಾಗತ, {name}!",
  "toast.loggedOut": "ನೀವು ಲಾಗ್ ಔಟ್ ಆಗಿದ್ದೀರಿ.",
  "toast.verified": "ಖಾತೆ ಪರಿಶೀಲಿಸಲಾಗಿದೆ.",
  "toast.passwordReset": "ಪಾಸ್‌ವರ್ಡ್ ಬದಲಾಗಿದೆ. ದಯವಿಟ್ಟು ಲಾಗಿನ್ ಮಾಡಿ.",

  "err.email_invalid": "ಸರಿಯಾದ ಇಮೇಲ್ ವಿಳಾಸ ನಮೂದಿಸಿ.",
  "err.phone_invalid": "10 ಅಂಕೆಗಳ ಮೊಬೈಲ್ ಸಂಖ್ಯೆ ನಮೂದಿಸಿ.",
  "err.password_weak": "ಪಾಸ್‌ವರ್ಡ್‌ನಲ್ಲಿ ಕನಿಷ್ಠ 8 ಅಕ್ಷರಗಳು ಮತ್ತು ಒಂದು ಅಂಕೆ ಇರಬೇಕು.",
  "err.name_required": "ನಿಮ್ಮ ಪೂರ್ಣ ಹೆಸರನ್ನು ನಮೂದಿಸಿ.",
  "err.required": "ಈ ಕ್ಷೇತ್ರ ಅಗತ್ಯವಿದೆ.",
  "err.not_logged_in": "ದಯವಿಟ್ಟು ಮೊದಲು ಲಾಗಿನ್ ಮಾಡಿ.",
  "err.forbidden": "ಇದನ್ನು ಮಾಡಲು ನಿಮಗೆ ಅನುಮತಿ ಇಲ್ಲ.",
  "err.email_taken": "ಈ ಇಮೇಲ್‌ನೊಂದಿಗೆ ಖಾತೆ ಈಗಾಗಲೇ ಇದೆ.",
  "err.otp_none": "ಕೋಡ್ ಸಿಗಲಿಲ್ಲ. ಹೊಸದನ್ನು ವಿನಂತಿಸಿ.",
  "err.otp_expired": "ಈ ಕೋಡ್ ಅವಧಿ ಮುಗಿದಿದೆ. ಹೊಸದನ್ನು ವಿನಂತಿಸಿ.",
  "err.otp_locked": "ಹಲವು ತಪ್ಪು ಪ್ರಯತ್ನಗಳು. ಹೊಸ ಕೋಡ್ ವಿನಂತಿಸಿ.",
  "err.otp_wrong": "ತಪ್ಪು ಕೋಡ್. {left} ಪ್ರಯತ್ನಗಳು ಉಳಿದಿವೆ.",
  "err.otp_wait": "ಹೊಸ ಕೋಡ್ ಕೇಳುವ ಮೊದಲು {s} ಸೆಕೆಂಡುಗಳು ಕಾಯಿರಿ.",
  "err.otp_format": "ಕೋಡ್ 6 ಅಂಕೆಗಳಾಗಿರಬೇಕು.",
  "err.no_account": "ಈ ಇಮೇಲ್‌ಗೆ ಯಾವುದೇ ಖಾತೆ ಸಿಗಲಿಲ್ಲ.",
  "err.invalid_credentials": "ಇಮೇಲ್ ಅಥವಾ ಪಾಸ್‌ವರ್ಡ್ ತಪ್ಪಾಗಿದೆ.",
  "err.locked": "ಹಲವು ವಿಫಲ ಪ್ರಯತ್ನಗಳು. {m} ನಿಮಿಷದ ನಂತರ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.",
  "err.not_verified": "ದಯವಿಟ್ಟು ಮೊದಲು ನಿಮ್ಮ ಇಮೇಲ್ ಪರಿಶೀಲಿಸಿ.",
  "err.unknown": "ಏನೋ ತಪ್ಪಾಗಿದೆ. ದಯವಿಟ್ಟು ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.",
};

export const DICTS: Record<Lang, Dict> = {
  en: { ...en, ...en2, ...en3, ...en4, ...en5, ...en6, ...en7, ...en8, ...en9, ...en10, ...en11, ...en12, ...en13, ...en14, ...en15, ...en16, ...en17, ...en18, ...en19, ...en20, ...en21 },
  hi: { ...hi, ...hi2, ...hi3, ...hi4, ...hi5, ...hi6, ...hi7, ...hi8, ...hi9, ...hi10, ...hi11, ...hi12, ...hi13, ...hi14, ...hi15, ...hi16, ...hi17, ...hi18, ...hi19, ...hi20, ...hi21 },
  kn: { ...kn, ...kn2, ...kn3, ...kn4, ...kn5, ...kn6, ...kn7, ...kn8, ...kn9, ...kn10, ...kn11, ...kn12, ...kn13, ...kn14, ...kn15, ...kn16, ...kn17, ...kn18, ...kn19, ...kn20, ...kn21 },
};

/** Pick the text for the current language, falling back to English. */
export function pick(text: L, lang: Lang): string {
  return text[lang] || text.en;
}

export type TFn = (key: string, vars?: Record<string, string | number>) => string;

export function translate(lang: Lang, key: string, vars?: Record<string, string | number>): string {
  let s = DICTS[lang][key] ?? DICTS.en[key] ?? key; // fall back to English
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v));
  return s;
}

export function loadLang(): Lang {
  try {
    const v = localStorage.getItem("qtech.lang");
    if (v === "en" || v === "hi" || v === "kn") return v;
  } catch {
    /* ignore */
  }
  return "en";
}

export const I18nContext = createContext<{ lang: Lang; setLang: (l: Lang) => void; t: TFn }>({
  lang: "en",
  setLang: () => {},
  t: (k) => k,
});
export const useT = () => useContext(I18nContext);
