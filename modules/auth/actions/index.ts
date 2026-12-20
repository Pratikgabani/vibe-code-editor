"use server";

import { getCachedServerSession } from "@/lib/auth-session";

export const currentUser = async () => {
  const session = await getCachedServerSession();
  return session?.user;
};
