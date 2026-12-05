const who = document.getElementById("who");
try {
  const response = await fetch("/api/me", { redirect: "manual" });
  if (!response.ok) throw new Error("not signed in");
  const { email } = await response.json();
  who.textContent = `Signed in as ${email}.`;
} catch {
  who.textContent = "Your sign-in has ended. Reload the page to sign in again.";
}
