// Stage 20: the help assistant's intent model and service finder (no backend needed).
import { classify, detectLang, findServices } from "../src/lib/assistant";
import { SEED_SERVICES } from "../src/lib/seed";

let pass = 0, fail = 0;
const ok = (name: string, cond: boolean) => { if (cond) { pass++; console.log("  PASS " + name); } else { fail++; console.log("  FAIL " + name); } };

const cases: [string, string][] = [
  ["What documents do I need for a home loan?", "docs"],
  ["papers to bring for KYC update", "docs"],
  ["होम लोन के लिए कौन से दस्तावेज़ चाहिए", "docs"],
  ["ಗೃಹ ಸಾಲಕ್ಕೆ ಯಾವ ದಾಖಲೆಗಳು ಬೇಕು", "docs"],
  ["Where is my token?", "token"],
  ["how long is the queue", "token"],
  ["मेरी बारी कब आएगी", "token"],
  ["ನನ್ನ ಸರದಿ ಯಾವಾಗ", "token"],
  ["status of my application", "app"],
  ["मेरे आवेदन की स्थिति", "app"],
  ["ನನ್ನ ಅರ್ಜಿಯ ಸ್ಥಿತಿ", "app"],
  ["I want to book an appointment", "book"],
  ["cancel my booking", "move"],
  ["priority for senior citizens", "priority"],
  ["वरिष्ठ नागरिक प्राथमिकता", "priority"],
  ["is my aadhaar safe?", "aadhaar"],
  ["bank timings on sunday", "hours"],
  ["what is the fee", "fee"],
  ["I want to file a complaint", "complaint"],
  ["book for my mother", "family"],
  ["hello", "greet"],
  ["ನಮಸ್ಕಾರ", "greet"],
  ["thank you", "thanks"],
];
console.log("Intent model");
for (const [q, want] of cases) ok(`"${q}" -> ${want}`, classify(q).intent === want);
ok("gibberish -> no intent", classify("xyzzy qwerty").intent === null);

console.log("Language");
ok("Hindi script", detectLang("मेरी बारी", "en") === "hi");
ok("Kannada script", detectLang("ನನ್ನ ಸರದಿ", "en") === "kn");
ok("Latin script keeps the screen language", detectLang("token", "kn") === "kn");

console.log("Finding the service");
const hl = findServices("documents for home loan", SEED_SERVICES, "pnb");
ok("home loan found, the person's bank first", hl.length > 0 && /home loan/i.test(hl[0].name.en) && hl[0].bankId === "pnb");
const kyc = findServices("KYC update papers", SEED_SERVICES);
ok("KYC update found", kyc.length > 0 && /kyc/i.test(kyc[0].name.en));
const kn = findServices("ಗೃಹ ಸಾಲಕ್ಕೆ ಯಾವ ದಾಖಲೆಗಳು ಬೇಕು", SEED_SERVICES);
ok("Kannada service name found", kn.length > 0);
ok("no service in a token question", findServices("where is my token", SEED_SERVICES).length === 0);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
