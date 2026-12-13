// Starter data: six banks, two demo branches each, six services per bank.
// Document lists follow RBI's KYC Master Direction (officially valid documents, PAN or Form 60)
// and the banks' public pages (see README "Sources"). Bank admins can change everything.
import type { AiKind, AiMode, Bank, Branch, L, RequiredDoc, Service } from "./types";

const l = (en: string, hi: string, kn: string): L => ({ en, hi, kn });

/** Demo lending rate per gram of 22 carat gold (22K was about ₹13,160/g in Bengaluru on 7 Nov 2026). Bank admins change it. */
const DEMO_GOLD_RATE = { perGram: 13000, at: 0, by: "Starter data" };

export const SEED_BANKS: Bank[] = [
  { id: "sbi", short: "SBI", sector: "public", active: true, goldRate: DEMO_GOLD_RATE, name: l("State Bank of India", "भारतीय स्टेट बैंक", "ಭಾರತೀಯ ಸ್ಟೇಟ್ ಬ್ಯಾಂಕ್") },
  { id: "pnb", short: "PNB", sector: "public", active: true, goldRate: DEMO_GOLD_RATE, name: l("Punjab National Bank", "पंजाब नैशनल बैंक", "ಪಂಜಾಬ್ ನ್ಯಾಷನಲ್ ಬ್ಯಾಂಕ್") },
  { id: "canara", short: "Canara", sector: "public", active: true, goldRate: DEMO_GOLD_RATE, name: l("Canara Bank", "केनरा बैंक", "ಕೆನರಾ ಬ್ಯಾಂಕ್") },
  { id: "hdfc", short: "HDFC", sector: "private", active: true, goldRate: DEMO_GOLD_RATE, name: l("HDFC Bank", "एचडीएफसी बैंक", "ಎಚ್‌ಡಿಎಫ್‌ಸಿ ಬ್ಯಾಂಕ್") },
  { id: "icici", short: "ICICI", sector: "private", active: true, goldRate: DEMO_GOLD_RATE, name: l("ICICI Bank", "आईसीआईसीआई बैंक", "ಐಸಿಐಸಿಐ ಬ್ಯಾಂಕ್") },
  { id: "axis", short: "Axis", sector: "private", active: true, goldRate: DEMO_GOLD_RATE, name: l("Axis Bank", "एक्सिस बैंक", "ಆಕ್ಸಿಸ್ ಬ್ಯಾಂಕ್") },
];

/** Demo branches (not real addresses). */
const AREAS: { id: string; name: L; address: L }[] = [
  { id: "vjn", name: l("Vijayanagar", "विजयनगर", "ವಿಜಯನಗರ"), address: l("Demo address, Vijayanagar, Bengaluru", "डेमो पता, विजयनगर, बेंगलुरु", "ಡೆಮೊ ವಿಳಾಸ, ವಿಜಯನಗರ, ಬೆಂಗಳೂರು") },
  { id: "jng", name: l("Jayanagar", "जयनगर", "ಜಯನಗರ"), address: l("Demo address, Jayanagar, Bengaluru", "डेमो पता, जयनगर, बेंगलुरु", "ಡೆಮೊ ವಿಳಾಸ, ಜಯನಗರ, ಬೆಂಗಳೂರು") },
];
export const SEED_BRANCHES: Branch[] = SEED_BANKS.flatMap((b) =>
  AREAS.map((a) => ({
    id: `${b.id}-${a.id}`,
    bankId: b.id,
    name: a.name,
    city: l("Bengaluru", "बेंगलुरु", "ಬೆಂಗಳೂರು"),
    address: a.address,
    active: true,
  })),
);

// ---------------------------------------------------------------- documents

type D = Omit<RequiredDoc, "id" | "group"> & { id?: string };
const doc = (
  id: string,
  name: L,
  instructions: L,
  opts: { mandatory?: boolean; types?: RequiredDoc["types"]; maxMb?: number; ai?: [AiKind, AiMode]; checkName?: boolean } = {},
): RequiredDoc => ({
  id,
  name,
  instructions,
  mandatory: opts.mandatory ?? true,
  types: opts.types ?? ["pdf", "jpg", "png"],
  maxMb: opts.maxMb ?? 5,
  ...(opts.ai ? { ai: { kind: opts.ai[0], mode: opts.ai[1], ...(opts.checkName === false ? { checkName: false } : {}) } } : {}),
});
const inGroup = (g: { id: string; label: L }, d: RequiredDoc, mandatory = true): RequiredDoc => ({ ...d, mandatory, group: g });

const OVD = { id: "ovd", label: l("Identity & address proof (OVD)", "पहचान और पते का प्रमाण (OVD)", "ಗುರುತು ಮತ್ತು ವಿಳಾಸ ಪುರಾವೆ (OVD)") };
const OWN = { id: "goldown", label: l("Proof that the gold is yours", "सोना आपका होने का प्रमाण", "ಚಿನ್ನ ನಿಮ್ಮದು ಎಂಬ ಪುರಾವೆ") };
const PAN_OR_60 = { id: "pan60", label: l("PAN or Form 60", "पैन या फ़ॉर्म 60", "ಪ್ಯಾನ್ ಅಥವಾ ಫಾರ್ಮ್ 60") };

/** RBI officially valid documents: any one, showing name and current address. */
const ovd = (prefix = "ovd", label = OVD, checkName = true): RequiredDoc[] => [
  inGroup(label, doc(`${prefix}-aadhaar`, l("Aadhaar card", "आधार कार्ड", "ಆಧಾರ್ ಕಾರ್ಡ್"), l("Front and back. You may mask the first 8 digits.", "आगे और पीछे। पहले 8 अंक छिपा सकते हैं।", "ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ. ಮೊದಲ 8 ಅಂಕೆಗಳನ್ನು ಮರೆಮಾಡಬಹುದು."), { ai: ["aadhaar", "strict"], checkName })),
  inGroup(label, doc(`${prefix}-passport`, l("Passport", "पासपोर्ट", "ಪಾಸ್‌ಪೋರ್ಟ್"), l("First and last pages.", "पहला और अंतिम पृष्ठ।", "ಮೊದಲ ಮತ್ತು ಕೊನೆಯ ಪುಟಗಳು."), { ai: ["passport", "strict"], checkName })),
  inGroup(label, doc(`${prefix}-dl`, l("Driving licence", "ड्राइविंग लाइसेंस", "ಚಾಲನಾ ಪರವಾನಗಿ"), l("Front and back, valid on today's date.", "आगे और पीछे, आज की तारीख़ में मान्य।", "ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ, ಇಂದಿಗೆ ಮಾನ್ಯ."), { ai: ["dl", "strict"], checkName })),
  inGroup(label, doc(`${prefix}-voter`, l("Voter ID (EPIC)", "मतदाता पहचान पत्र (EPIC)", "ಮತದಾರರ ಗುರುತಿನ ಚೀಟಿ (EPIC)"), l("Front and back.", "आगे और पीछे।", "ಮುಂಭಾಗ ಮತ್ತು ಹಿಂಭಾಗ."), { ai: ["voter", "strict"], checkName })),
  inGroup(label, doc(`${prefix}-nrega`, l("NREGA job card", "नरेगा जॉब कार्ड", "ನರೇಗಾ ಜಾಬ್ ಕಾರ್ಡ್"), l("Signed by a State Government officer.", "राज्य सरकार के अधिकारी द्वारा हस्ताक्षरित।", "ರಾಜ್ಯ ಸರ್ಕಾರಿ ಅಧಿಕಾರಿಯ ಸಹಿಯೊಂದಿಗೆ."))),
  inGroup(label, doc(`${prefix}-npr`, l("NPR letter", "एनपीआर पत्र", "ಎನ್‌ಪಿಆರ್ ಪತ್ರ"), l("Letter from the National Population Register with name and address.", "राष्ट्रीय जनसंख्या रजिस्टर का पत्र, नाम और पते सहित।", "ಹೆಸರು ಮತ್ತು ವಿಳಾಸವಿರುವ ರಾಷ್ಟ್ರೀಯ ಜನಸಂಖ್ಯಾ ನೋಂದಣಿ ಪತ್ರ."))),
];
const panOr60 = (): RequiredDoc[] => [
  inGroup(PAN_OR_60, doc("pan", l("PAN card", "पैन कार्ड", "ಪ್ಯಾನ್ ಕಾರ್ಡ್"), l("Clear copy or the e-PAN PDF.", "साफ़ प्रति या ई-पैन PDF।", "ಸ್ಪಷ್ಟ ಪ್ರತಿ ಅಥವಾ ಇ-ಪ್ಯಾನ್ PDF."), { ai: ["pan", "strict"] })),
  inGroup(PAN_OR_60, doc("form60", l("Form 60", "फ़ॉर्म 60", "ಫಾರ್ಮ್ 60"), l("Signed Form 60, only if you do not have a PAN.", "हस्ताक्षरित फ़ॉर्म 60, केवल यदि आपके पास पैन नहीं है।", "ಸಹಿ ಮಾಡಿದ ಫಾರ್ಮ್ 60, ಪ್ಯಾನ್ ಇಲ್ಲದಿದ್ದರೆ ಮಾತ್ರ."), { ai: ["form60", "advisory"] })),
];
const pan = (mandatory = true) =>
  doc("pan", l("PAN card", "पैन कार्ड", "ಪ್ಯಾನ್ ಕಾರ್ಡ್"), l("Clear copy or the e-PAN PDF.", "साफ़ प्रति या ई-पैन PDF।", "ಸ್ಪಷ್ಟ ಪ್ರತಿ ಅಥವಾ ಇ-ಪ್ಯಾನ್ PDF."), { mandatory, ai: ["pan", "strict"] });
const photo = (mandatory = true) =>
  doc("photo", l("Passport-size photo", "पासपोर्ट साइज़ फ़ोटो", "ಪಾಸ್‌ಪೋರ್ಟ್ ಗಾತ್ರದ ಫೋಟೋ"), l("Recent colour photo, plain background, face clearly visible.", "हाल की रंगीन फ़ोटो, सादी पृष्ठभूमि, चेहरा साफ़।", "ಇತ್ತೀಚಿನ ಬಣ್ಣದ ಫೋಟೋ, ಸರಳ ಹಿನ್ನೆಲೆ, ಮುಖ ಸ್ಪಷ್ಟ."), { mandatory, types: ["jpg", "png"], maxMb: 1, ai: ["photo", "strict"] });
const utility = () =>
  doc("utility", l("Utility bill (under 2 months old)", "उपयोगिता बिल (2 महीने से कम पुराना)", "ಯುಟಿಲಿಟಿ ಬಿಲ್ (2 ತಿಂಗಳೊಳಗಿನ)"), l("Only if your ID shows an old address. Electricity, water, gas or phone bill.", "केवल यदि पहचान पत्र पर पुराना पता है। बिजली, पानी, गैस या फ़ोन बिल।", "ನಿಮ್ಮ ಗುರುತಿನ ಚೀಟಿಯಲ್ಲಿ ಹಳೆಯ ವಿಳಾಸವಿದ್ದರೆ ಮಾತ್ರ. ವಿದ್ಯುತ್, ನೀರು, ಅನಿಲ ಅಥವಾ ಫೋನ್ ಬಿಲ್."), { mandatory: false, ai: ["utility_bill", "advisory"] });
const salary = (months: number) =>
  doc("salary", l(`Salary slips (latest ${months})`, `वेतन पर्ची (नवीनतम ${months})`, `ಸಂಬಳ ಚೀಟಿಗಳು (ಇತ್ತೀಚಿನ ${months})`), l("All in one PDF if possible.", "हो सके तो सब एक PDF में।", "ಸಾಧ್ಯವಾದರೆ ಎಲ್ಲವನ್ನೂ ಒಂದೇ PDF ನಲ್ಲಿ."), { types: ["pdf", "jpg", "png"], maxMb: 10, ai: ["salary_slip", "advisory"] });
const statement = (months: number) =>
  doc("statement", l(`Bank statement (last ${months} months)`, `बैंक स्टेटमेंट (पिछले ${months} महीने)`, `ಬ್ಯಾಂಕ್ ಸ್ಟೇಟ್‌ಮೆಂಟ್ (ಕಳೆದ ${months} ತಿಂಗಳು)`), l("Salary account statement as a PDF.", "वेतन खाते का स्टेटमेंट PDF में।", "ಸಂಬಳ ಖಾತೆಯ ಸ್ಟೇಟ್‌ಮೆಂಟ್ PDF ಆಗಿ."), { types: ["pdf"], maxMb: 10, ai: ["bank_statement", "advisory"] });

// ---------------------------------------------------------------- services

type Tpl = { key: string; gold?: boolean; prefix: string; name: L; category: L; description: L; fee: number; days: number; minutes: number; docs: (bank: string) => RequiredDoc[] };
const ACCOUNTS = l("Accounts", "खाते", "ಖಾತೆಗಳು");
const LOANS = l("Loans", "ऋण", "ಸಾಲಗಳು");
const KYC = l("KYC & updates", "केवाईसी और अपडेट", "ಕೆವೈಸಿ ಮತ್ತು ನವೀಕರಣ");

const TEMPLATES: Tpl[] = [
  {
    key: "savings",
    prefix: "S",
    name: l("Savings account opening", "बचत खाता खोलना", "ಉಳಿತಾಯ ಖಾತೆ ತೆರೆಯುವುದು"),
    category: ACCOUNTS,
    description: l("Open a regular savings account with full KYC.", "पूरे केवाईसी के साथ सामान्य बचत खाता खोलें।", "ಪೂರ್ಣ ಕೆವೈಸಿಯೊಂದಿಗೆ ಸಾಮಾನ್ಯ ಉಳಿತಾಯ ಖಾತೆ ತೆರೆಯಿರಿ."),
    fee: 0,
    days: 1,
    minutes: 20,
    docs: () => [...ovd(), ...panOr60(), photo(), utility()],
  },
  {
    key: "rekyc",
    prefix: "K",
    name: l("KYC update (Re-KYC)", "केवाईसी अपडेट (री-केवाईसी)", "ಕೆವೈಸಿ ನವೀಕರಣ (ರೀ-ಕೆವೈಸಿ)"),
    category: KYC,
    description: l("Periodic KYC update for an existing account, or change of address.", "मौजूदा खाते का आवधिक केवाईसी अपडेट या पते में बदलाव।", "ಈಗಿನ ಖಾತೆಯ ಆವರ್ತಕ ಕೆವೈಸಿ ನವೀಕರಣ ಅಥವಾ ವಿಳಾಸ ಬದಲಾವಣೆ."),
    fee: 0,
    days: 2,
    minutes: 10,
    docs: () => [...ovd(), pan(false), photo()],
  },
  {
    key: "personal",
    prefix: "P",
    name: l("Personal loan (salaried)", "व्यक्तिगत ऋण (वेतनभोगी)", "ವೈಯಕ್ತಿಕ ಸಾಲ (ಸಂಬಳದಾರರು)"),
    category: LOANS,
    description: l("Unsecured loan for salaried employees.", "वेतनभोगी कर्मचारियों के लिए बिना ज़मानत ऋण।", "ಸಂಬಳದಾರ ಉದ್ಯೋಗಿಗಳಿಗೆ ಭದ್ರತೆ ರಹಿತ ಸಾಲ."),
    fee: 0,
    days: 3,
    minutes: 20,
    // HDFC's page asks for the last 3 months' statements and the 2 latest salary slips.
    docs: (bank) => [...ovd(), pan(), photo(), salary(bank === "hdfc" ? 2 : 3), statement(bank === "hdfc" ? 3 : 6)],
  },
  {
    key: "home",
    prefix: "H",
    name: l("Home loan (salaried)", "गृह ऋण (वेतनभोगी)", "ಗೃಹ ಸಾಲ (ಸಂಬಳದಾರರು)"),
    category: LOANS,
    description: l("Loan to buy or build a home.", "घर ख़रीदने या बनाने के लिए ऋण।", "ಮನೆ ಖರೀದಿಸಲು ಅಥವಾ ಕಟ್ಟಲು ಸಾಲ."),
    fee: 0,
    days: 10,
    minutes: 30,
    docs: () => [
      ...ovd(),
      pan(),
      photo(),
      salary(3),
      doc("form16", l("Form 16 (latest)", "फ़ॉर्म 16 (नवीनतम)", "ಫಾರ್ಮ್ 16 (ಇತ್ತೀಚಿನ)"), l("From your employer.", "आपके नियोक्ता से।", "ನಿಮ್ಮ ಉದ್ಯೋಗದಾತರಿಂದ."), { types: ["pdf"], ai: ["form16", "advisory"] }),
      doc("itr", l("Income tax returns (last 2 years)", "आयकर रिटर्न (पिछले 2 वर्ष)", "ಆದಾಯ ತೆರಿಗೆ ರಿಟರ್ನ್ (ಕಳೆದ 2 ವರ್ಷ)"), l("ITR-V acknowledgements.", "ITR-V पावती।", "ITR-V ಸ್ವೀಕೃತಿಗಳು."), { types: ["pdf"], maxMb: 10, ai: ["itr", "advisory"] }),
      statement(6),
      doc("sale", l("Sale agreement or allotment letter", "बिक्री अनुबंध या आवंटन पत्र", "ಮಾರಾಟ ಒಪ್ಪಂದ ಅಥವಾ ಹಂಚಿಕೆ ಪತ್ರ"), l("Stamped agreement of sale, or builder's allotment letter.", "मुहरबंद बिक्री अनुबंध या बिल्डर का आवंटन पत्र।", "ಮುದ್ರಾಂಕಿತ ಮಾರಾಟ ಒಪ್ಪಂದ ಅಥವಾ ಬಿಲ್ಡರ್ ಹಂಚಿಕೆ ಪತ್ರ."), { types: ["pdf"], maxMb: 20, ai: ["property", "advisory"] }),
      doc("plan", l("Approved building plan", "स्वीकृत भवन नक्शा", "ಅನುಮೋದಿತ ಕಟ್ಟಡ ನಕ್ಷೆ"), l("Copy of the sanctioned plan.", "स्वीकृत नक्शे की प्रति।", "ಮಂಜೂರಾದ ನಕ್ಷೆಯ ಪ್ರತಿ."), { mandatory: false, types: ["pdf"], maxMb: 20, ai: ["property", "advisory"] }),
      doc("noc", l("NOC from builder or society", "बिल्डर या सोसाइटी से एनओसी", "ಬಿಲ್ಡರ್ ಅಥವಾ ಸೊಸೈಟಿಯಿಂದ ಎನ್‌ಒಸಿ"), l("No-objection certificate, if applicable.", "अनापत्ति प्रमाणपत्र, यदि लागू हो।", "ಅನ್ವಯಿಸಿದರೆ ಆಕ್ಷೇಪಣೆ ರಹಿತ ಪ್ರಮಾಣಪತ್ರ."), { mandatory: false, types: ["pdf"], ai: ["property", "advisory"] }),
    ],
  },
  {
    key: "education",
    prefix: "E",
    name: l("Education loan", "शिक्षा ऋण", "ಶಿಕ್ಷಣ ಸಾಲ"),
    category: LOANS,
    description: l("Loan for higher studies in India or abroad, with a parent as co-borrower.", "भारत या विदेश में उच्च शिक्षा के लिए ऋण, अभिभावक सह-उधारकर्ता।", "ಭಾರತ ಅಥವಾ ವಿದೇಶದಲ್ಲಿ ಉನ್ನತ ಶಿಕ್ಷಣಕ್ಕೆ ಸಾಲ, ಪೋಷಕರು ಸಹ-ಸಾಲಗಾರರು."),
    fee: 0,
    days: 7,
    minutes: 30,
    docs: () => [
      ...ovd(),
      pan(false),
      photo(),
      doc("admission", l("Admission letter", "प्रवेश पत्र", "ಪ್ರವೇಶ ಪತ್ರ"), l("Proof of admission to the course.", "पाठ्यक्रम में प्रवेश का प्रमाण।", "ಕೋರ್ಸ್‌ಗೆ ಪ್ರವೇಶದ ಪುರಾವೆ."), { types: ["pdf", "jpg", "png"], ai: ["admission", "advisory"] }),
      doc("fees", l("Fee structure / schedule of expenses", "शुल्क संरचना / ख़र्च का विवरण", "ಶುಲ್ಕ ರಚನೆ / ವೆಚ್ಚದ ವಿವರ"), l("From the college or university.", "कॉलेज या विश्वविद्यालय से।", "ಕಾಲೇಜು ಅಥವಾ ವಿಶ್ವವಿದ್ಯಾಲಯದಿಂದ.")),
      doc("marks", l("Marksheet of last qualifying exam", "अंतिम योग्यता परीक्षा की अंकतालिका", "ಕೊನೆಯ ಅರ್ಹತಾ ಪರೀಕ್ಷೆಯ ಅಂಕಪಟ್ಟಿ"), l("Plus entrance exam result, if any.", "साथ में प्रवेश परीक्षा का परिणाम, यदि हो।", "ಜೊತೆಗೆ ಪ್ರವೇಶ ಪರೀಕ್ಷೆಯ ಫಲಿತಾಂಶ, ಇದ್ದರೆ."), { ai: ["marksheet", "advisory"] }),
      doc("cob-pan", l("Co-borrower (parent) PAN card", "सह-उधारकर्ता (अभिभावक) पैन कार्ड", "ಸಹ-ಸಾಲಗಾರ (ಪೋಷಕ) ಪ್ಯಾನ್ ಕಾರ್ಡ್"), l("PAN of the parent or guardian.", "माता-पिता या अभिभावक का पैन।", "ಪೋಷಕರು ಅಥವಾ ರಕ್ಷಕರ ಪ್ಯಾನ್."), { ai: ["pan", "strict"], checkName: false }),
      doc("cob-income", l("Co-borrower income proof", "सह-उधारकर्ता आय प्रमाण", "ಸಹ-ಸಾಲಗಾರರ ಆದಾಯ ಪುರಾವೆ"), l("Salary slips, ITR or income certificate.", "वेतन पर्ची, आईटीआर या आय प्रमाणपत्र।", "ಸಂಬಳ ಚೀಟಿ, ಐಟಿಆರ್ ಅಥವಾ ಆದಾಯ ಪ್ರಮಾಣಪತ್ರ."), { maxMb: 10 }),
    ],
  },
  {
    key: "gold",
    gold: true,
    prefix: "G",
    name: l("Gold loan", "स्वर्ण ऋण (गोल्ड लोन)", "ಚಿನ್ನದ ಸಾಲ"),
    category: LOANS,
    description: l(
      "Loan against your gold ornaments or bank-sold coins. List your gold online; the branch tests and values it in front of you on your visit.",
      "आपके सोने के गहनों या बैंक से ख़रीदे सिक्कों पर ऋण। ऑनलाइन अपने सोने की सूची दें; आपके आने पर शाखा आपके सामने उसकी जाँच और मूल्यांकन करेगी।",
      "ನಿಮ್ಮ ಚಿನ್ನದ ಆಭರಣಗಳು ಅಥವಾ ಬ್ಯಾಂಕ್‌ನಿಂದ ಖರೀದಿಸಿದ ನಾಣ್ಯಗಳ ಮೇಲೆ ಸಾಲ. ಆನ್‌ಲೈನ್‌ನಲ್ಲಿ ನಿಮ್ಮ ಚಿನ್ನದ ಪಟ್ಟಿ ನೀಡಿ; ನೀವು ಬಂದಾಗ ಶಾಖೆ ನಿಮ್ಮ ಎದುರೇ ಅದನ್ನು ಪರೀಕ್ಷಿಸಿ ಮೌಲ್ಯಮಾಪನ ಮಾಡುತ್ತದೆ.",
    ),
    fee: 0,
    days: 1,
    minutes: 30,
    // SBI: application, any OVD and photos; income proof only above ₹2.5 lakh. RBI 2025 directions: the lender verifies ownership.
    docs: () => [
      ...ovd(),
      ...panOr60(),
      photo(),
      inGroup(OWN, doc("gold-bill", l("Purchase bill of the gold", "सोने का ख़रीद बिल", "ಚಿನ್ನದ ಖರೀದಿ ಬಿಲ್"), l("Jeweller's invoice for the ornaments or coins, if you have it.", "गहनों या सिक्कों का जौहरी का बिल, यदि आपके पास है।", "ಆಭರಣ ಅಥವಾ ನಾಣ್ಯಗಳ ಆಭರಣ ವ್ಯಾಪಾರಿಯ ಬಿಲ್, ಇದ್ದರೆ."), { ai: ["gold_bill", "advisory"] })),
      inGroup(OWN, doc("gold-decl", l("Ownership declaration", "स्वामित्व घोषणा", "ಮಾಲೀಕತ್ವ ಘೋಷಣೆ"), l("If you have no bill: a signed letter saying the gold is yours and how you got it (bought, gift, inherited).", "बिल न हो तो: हस्ताक्षरित पत्र कि सोना आपका है और कैसे मिला (ख़रीदा, उपहार, विरासत)।", "ಬಿಲ್ ಇಲ್ಲದಿದ್ದರೆ: ಚಿನ್ನ ನಿಮ್ಮದು ಮತ್ತು ಹೇಗೆ ಬಂತು (ಖರೀದಿ, ಉಡುಗೊರೆ, ಪಿತ್ರಾರ್ಜಿತ) ಎಂದು ಸಹಿ ಮಾಡಿದ ಪತ್ರ."))),
      doc("gold-income", l("Income proof (loans above ₹2.5 lakh)", "आय प्रमाण (₹2.5 लाख से अधिक ऋण)", "ಆದಾಯ ಪುರಾವೆ (₹2.5 ಲಕ್ಷಕ್ಕಿಂತ ಹೆಚ್ಚಿನ ಸಾಲ)"), l("Salary slips or ITR. Only needed if you want more than ₹2.5 lakh.", "वेतन पर्ची या आईटीआर। केवल ₹2.5 लाख से अधिक के लिए।", "ಸಂಬಳ ಚೀಟಿ ಅಥವಾ ಐಟಿಆರ್. ₹2.5 ಲಕ್ಷಕ್ಕಿಂತ ಹೆಚ್ಚು ಬೇಕಿದ್ದರೆ ಮಾತ್ರ."), { mandatory: false, maxMb: 10 }),
    ],
  },
];

export const SEED_SERVICES: Service[] = SEED_BANKS.flatMap((b) =>
  TEMPLATES.map((t) => ({
    id: `${b.id}-${t.key}`,
    bankId: b.id,
    prefix: t.prefix,
    name: t.name,
    department: t.category,
    description: t.description,
    fee: t.fee,
    processingDays: t.days,
    avgMinutes: t.minutes,
    ...(t.gold ? { gold: true } : {}),
    active: true,
    documents: t.docs(b.id),
    docVersion: 1,
    updatedAt: 0,
    updatedBy: "Starter data",
  })),
);

/**
 * Common bank documents with ready translations and AI settings. In the admin editor,
 * "Add a common document" copies one of these. The admin can still edit every field.
 */
export const COMMON_DOCS: Omit<RequiredDoc, "id">[] = (() => {
  const seen = new Set<string>();
  const out: Omit<RequiredDoc, "id">[] = [];
  for (const s of SEED_SERVICES)
    for (const d of s.documents) {
      if (seen.has(d.name.en)) continue;
      seen.add(d.name.en);
      const { id: _id, group: _g, ...rest } = d;
      out.push({ ...rest, mandatory: true });
    }
  return out.sort((a, b) => a.name.en.localeCompare(b.name.en));
})();

export type { D };
