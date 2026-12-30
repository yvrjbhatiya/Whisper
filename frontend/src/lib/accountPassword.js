import { EmailAuthProvider, reauthenticateWithCredential, sendPasswordResetEmail, validatePassword } from "firebase/auth";
import { firebaseAuth } from "./firebaseAuth";

export const passwordIsLongEnough = (password) => password.length >= 8;

export async function confirmPassword(password) {
  const account = firebaseAuth.currentUser;
  if (!account?.email) throw new Error("Sign in with your Firebase email to continue.");
  await reauthenticateWithCredential(account, EmailAuthProvider.credential(account.email, password));
  if (account !== firebaseAuth.currentUser) throw new Error("The signed-in account changed.");
  return account;
}

export async function validateNewPassword(password) {
  if (!passwordIsLongEnough(password) || !(await validatePassword(firebaseAuth, password)).isValid) {
    throw new Error("Use at least 8 characters and meet your account's password requirements.");
  }
}

export async function sendResetLink(email) {
  try { await sendPasswordResetEmail(firebaseAuth, email); }
  catch (error) { if (error.code !== "auth/user-not-found") throw error; }
}
