import { randomInt } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizeLoyalty, type LoyaltyConfig } from "@/lib/loyalty";
import { normalizePromos, type ClubPromos } from "@/lib/club-promos";
import { Friendly } from "@/lib/customer-accounts/server";

/** Servidor: configuración del club, la cuponera y cómo une a un cliente al club (con su regalo) */

const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const newMemberCode = () => Array.from({ length: 8 }, () => CODE_ALPHABET[randomInt(0, CODE_ALPHABET.length)]).join("");

export type ClubMemberRow = { account_id: string; code: string; points: number; stamps: number; cashback: number; joined_at: string };

async function businessDoc(db: SupabaseClient, businessId: string, collection: string) {
  const { data } = await db.from("sync_records").select("data").eq("business_id", businessId).eq("scope", "business").eq("collection", collection).eq("record_id", "__doc__").maybeSingle();
  return data?.data;
}

export async function loyaltyConfig(db: SupabaseClient, businessId: string): Promise<LoyaltyConfig> {
  return normalizeLoyalty(await businessDoc(db, businessId, "bpos_loyalty"));
}

export async function promosConfig(db: SupabaseClient, businessId: string): Promise<ClubPromos> {
  return normalizePromos(await businessDoc(db, businessId, "bpos_club_promos"));
}

export function memberOf(db: SupabaseClient, accountId: string) {
  return db.from("bpos_loyalty_members").select("account_id, code, points, stamps, cashback, joined_at").eq("account_id", accountId).maybeSingle();
}

/** Une la cuenta al club si aún no es socio (con su regalo de bienvenida). Regresa el socio. */
export async function ensureClubMember(db: SupabaseClient, businessId: string, accountId: string, config: LoyaltyConfig) {
  let { data: member } = await memberOf(db, accountId);
  if (member) return { member: member as ClubMemberRow, joined: false };
  if (!config.enabled) throw new Friendly("Por ahora el club no está activo.");
  const welcome = config.welcomeAmount;
  const gift = {
    points: config.kind === "puntos" ? Math.round(welcome) : 0,
    stamps: config.kind === "sellos" ? Math.round(welcome) : 0,
    cashback: config.kind === "cashback" ? Math.round(welcome * 100) / 100 : 0,
  };
  for (let i = 0; i < 5 && !member; i += 1) {
    const { error } = await db.from("bpos_loyalty_members").insert({ account_id: accountId, business_id: businessId, code: newMemberCode(), ...gift });
    if (error && !/duplicate|unique/i.test(error.message)) throw new Error(error.message);
    ({ data: member } = await memberOf(db, accountId));
  }
  if (!member) throw new Error("No se pudo crear la tarjeta.");
  if (gift.points || gift.stamps || gift.cashback || config.welcomeText) {
    await db.from("bpos_loyalty_movements").insert({ business_id: businessId, account_id: accountId, kind: "bienvenida", ...gift, ref: "bienvenida", note: config.welcomeText });
  }
  return { member: member as ClubMemberRow, joined: true };
}
