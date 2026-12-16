import { createClient } from "npm:@supabase/supabase-js@2";
function readKey(name:string,legacy:string){const raw=Deno.env.get(name);if(raw){const keys=JSON.parse(raw) as Record<string,string>;const v=keys.default??Object.values(keys)[0];if(v)return v;}const v=Deno.env.get(legacy);if(v)return v;throw new Error(`Missing ${name}`)}
async function hmac(secret:string,value:string){const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);const sig=await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(value));return [...new Uint8Array(sig)].map(x=>x.toString(16).padStart(2,"0")).join("")}
function equal(a:string,b:string){if(a.length!==b.length)return false;let diff=0;for(let i=0;i<a.length;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);return diff===0}
const cors={"Access-Control-Allow-Headers":"apikey,content-type","Access-Control-Allow-Methods":"POST,OPTIONS","Vary":"Origin"};
Deno.serve(async req=>{
 const origin=req.headers.get("origin")??"",allowed=Deno.env.get("MOMENTA_SITE_ORIGIN")??"https://momentasports.in",headers={...cors,"Access-Control-Allow-Origin":allowed};if(req.method==="OPTIONS")return new Response("ok",{headers});if(origin&&origin!==allowed&&!origin.startsWith("http://localhost:")&&!origin.startsWith("http://127.0.0.1:"))return Response.json({error:"Origin not allowed"},{status:403,headers});if(req.method!=="POST")return Response.json({error:"Method not allowed"},{status:405,headers});
 try{const {booking_id,razorpay_order_id,razorpay_payment_id,razorpay_signature}=await req.json();if(!booking_id||!razorpay_order_id||!razorpay_payment_id||!razorpay_signature)return Response.json({error:"Missing payment verification details"},{status:400,headers});
  const url=Deno.env.get("SUPABASE_URL")!,secret=readKey("SUPABASE_SECRET_KEYS","SUPABASE_SERVICE_ROLE_KEY"),supabase=createClient(url,secret,{auth:{persistSession:false,autoRefreshToken:false}});
  const {data:booking,error}=await supabase.from("bookings").select("id,booking_reference,payment_reference,razorpay_order_id,payment_status,booking_status,amount_paid,total_amount").eq("id",booking_id).single();if(error)throw error;
  if(booking.payment_status==="paid")return Response.json({ok:true,booking_reference:booking.booking_reference,already_confirmed:true},{headers});
  if(booking.razorpay_order_id!==razorpay_order_id) return Response.json({error:"Payment order does not match this booking"},{status:400,headers});
  const keyId=Deno.env.get("RAZORPAY_KEY_ID"),keySecret=Deno.env.get("RAZORPAY_KEY_SECRET");if(!keyId||!keySecret)throw new Error("Payment verification is not configured");
  const expected=await hmac(keySecret,`${razorpay_order_id}|${razorpay_payment_id}`);if(!equal(expected,String(razorpay_signature)))return Response.json({error:"Payment signature verification failed"},{status:400,headers});
  const auth=btoa(`${keyId}:${keySecret}`),resp=await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(razorpay_payment_id)}`,{headers:{Authorization:`Basic ${auth}`}}),payment=await resp.json();
  if(!resp.ok||payment.order_id!==razorpay_order_id||payment.status!=="captured")return Response.json({error:"Payment is not captured yet. The booking remains pending."},{status:409,headers});
  const {error:confirmError}=await supabase.rpc("confirm_paid_booking",{p_booking_id:booking_id,p_payment_reference:razorpay_payment_id});if(confirmError)throw confirmError;
  return Response.json({ok:true,booking_reference:booking.booking_reference,amount_paid:booking.total_amount},{headers});
 }catch(error){console.error("Payment verification failed",error instanceof Error?error.message:"unknown");return Response.json({error:"Payment could not be verified yet. Contact Momenta with your payment reference."},{status:409,headers});}
});
