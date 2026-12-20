import NextAuth from "next-auth"
import type { UserRole } from "@prisma/client"
import {PrismaAdapter} from "@auth/prisma-adapter"
import { db } from "./lib/db"
import authConfig from "./auth.config"
import { getAuthUserProfileById, syncJwtTokenClaims } from "@/lib/auth-user"

export const { handlers, signIn, signOut, auth } = NextAuth({
  callbacks:{
    async signIn({user , account}){
        if(!user?.email || !account) return false

        const existingUser = await db.user.findUnique({
            where:{
                email: user.email
            }
        })

        if(!existingUser){
           const newUser = await db.user.create({
            data:{
                email: user.email!,
                name: user.name,
                image: user.image,
                accounts:{
                    create:{
                        type: account.type,
                        provider: account.provider,
                        providerAccountId: account.providerAccountId,
                        refresh_token: account.refresh_token,
                        access_token: account.access_token,
                        expires_at: account.expires_at,
                        token_type: account.token_type,
                        scope: account.scope,
                        id_token: account.id_token,
                        session_state: typeof account.session_state === "string" ? account.session_state : undefined
                    }
                }
            }
            })
            if(!newUser) return false
        }else{
            const existingAccount = await db.account.findUnique({
                where:{
                    provider_providerAccountId:{
                        provider: account.provider,
                        providerAccountId: account.providerAccountId
                    }
                    }
            })

            if(!existingAccount){
                await db.account.create({
                    data:{
                        userId: existingUser.id,
                        type: account.type,
                        provider: account.provider,
                        providerAccountId: account.providerAccountId,
                        refresh_token: account.refresh_token,
                        access_token: account.access_token,
                        expires_at: account.expires_at,
                        token_type: account.token_type,
                        scope: account.scope,
                        id_token: account.id_token,
                        session_state: typeof account.session_state === "string" ? account.session_state : undefined
                    }
                })
            }
        }

        return true
    },
    async jwt({ token, user, trigger }) {
        // token.sub is the user id from the database, not the provider account id
        return syncJwtTokenClaims({
            token,
            user: user as
              | { name?: string | null; email?: string | null; role?: UserRole }
              | undefined,
            trigger,
            lookupUserProfile: getAuthUserProfileById,
        })
    },
    async session({session , token}){
        if(session.user && token.sub){
            session.user.id = token.sub
        }

        if(token.sub && session.user){
            session.user.role = token.role
        }
        return session
    }
    },
    session: {
        strategy: "jwt"
    },
    secret: process.env.AUTH_SECRET,
    adapter: PrismaAdapter(db),
    ...authConfig
})