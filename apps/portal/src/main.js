import { createClient } from "@supabase/supabase-js";
import "./styles.css";

window.supabase = { createClient };

const scripts = [
  "00-state.js",
  "10-dashboard.js",
  "20-profile.js",
  "30-notifications.js",
  "40-session.js",
  "50-notices.js",
  "51-notice-sync.js",
  "55-coins.js",
  "56-vault.js",
  "60-quizzes.js",
  "70-accounts.js",
  "80-answers.js",
  "90-notes.js",
  "100-polls.js",
  "110-questions.js",
  "120-navigation.js",
  "130-forms.js",
  "140-bootstrap.js"
];

for (const scriptName of scripts) {
  await new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = `/scripts/${scriptName}`;
    script.onload = resolve;
    script.onerror = () => reject(new Error(`Unable to load ${scriptName}.`));
    document.head.append(script);
  });
}
