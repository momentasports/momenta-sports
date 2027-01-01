import { createClient } from "npm:@supabase/supabase-js@2";
function serverKey(){const raw=Deno.env.get("SUPABASE_SECRET_KEYS");if(raw){const keys=JSON.parse(raw) as Record<string,string>;const key=keys.default??Object.values(keys)[0];if(key)return key;}const old=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");if(old)return old;throw new Error("Supabase server key missing")}
const cors={"Access-Control-Allow-Headers":"apikey,content-type","Access-Control-Allow-Methods":"GET,OPTIONS","Vary":"Origin"};
Deno.serve(async req=>{const origin=req.headers.get("origin")??"",allowed=Deno.env.get("MOMENTA_SITE_ORIGIN")??"https://momentasports.in",headers={...cors,"Access-Control-Allow-Origin":allowed};if(req.method==="OPTIONS")return new Response("ok",{headers});if(origin&&origin!==allowed&&!origin.startsWith("http://localhost:")&&!origin.startsWith("http://127.0.0.1:"))return Response.json({error:"Origin not allowed"},{status:403,headers});
 try{const u=new URL(req.url),date=u.searchParams.get("date")??"",resourceName=u.searchParams.get("resource")??"";if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!['shared_turf','badminton_court'].includes(resourceName))return Response.json({error:"Valid date and resource are required"},{status:400,headers});const supabase=createClient(Deno.env.get("SUPABASE_URL")!,serverKey(),{auth:{persistSession:false,autoRefreshToken:false}});const {error:expiryError}=await supabase.rpc("expire_stale_payment_holds");if(expiryError)throw expiryError;const {data:resource,error:resourceError}=await supabase.from("resources").select("id").eq("resource_name",resourceName).eq("active",true).single();if(resourceError)throw resourceError;const {data:slots,error}=await supabase.from("booking_slots").select("booking_id,booking_date,slot_start,slot_end,status").eq("resource_id",resource.id).eq("booking_date",date).in("status",["held","booked","blocked"]);if(error)throw error;
 const ids=[...new Set((slots??[]).map(s=>s.booking_id).filter((id):id is string=>Boolean(id)))];
 const bookingStates=new Map<string,string>(),activeHolds=new Set<string>();
 if(ids.length){
  const {data:bookings,error:bookingError}=await supabase.from("bookings").select("id,booking_status").in("id",ids);if(bookingError)throw bookingError;
  for(const b of bookings??[])bookingStates.set(b.id,b.booking_status);
  const {data:holds,error:holdError}=await supabase.from("payment_holds").select("booking_id").in("booking_id",ids).eq("status","active").gt("expires_at",new Date().toISOString());if(holdError)throw holdError;
  for(const h of holds??[])activeHolds.add(h.booking_id);
 }
 const unavailable=(slots??[]).filter(s=>s.status==="blocked"||
  (s.status==="booked"&&bookingStates.get(s.booking_id)==="confirmed")||
  (s.status==="held"&&bookingStates.get(s.booking_id)==="pending"&&activeHolds.has(s.booking_id)))
  .map(({booking_date,slot_start,slot_end,status})=>({booking_date,slot_start,slot_end,status}));
 return Response.json({resource:resourceName,date,unavailable},{headers});
 }catch(error){console.error("Availability query failed",error instanceof Error?error.message:"unknown");return Response.json({error:"Availability could not be loaded"},{status:500,headers});}
});
