import { createClient } from "npm:@supabase/supabase-js@2";

const cors = { "Access-Control-Allow-Headers": "apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS", "Vary": "Origin" };
const encoder = new TextEncoder();
async function digest(value: string) {
  const hash = await crypto.subtle.digest("SHA-256", encoder.encode(value));
  return [...new Uint8Array(hash)].map(x => x.toString(16).padStart(2,"0")).join("");
}
Deno.serve(async request => {
  const origin = request.headers.get("origin") ?? "";
  const allowed = Deno.env.get("MOMENTA_SITE_ORIGIN") ?? "https://momentasports.in";
  const headers = { ...cors, "Access-Control-Allow-Origin": allowed };
  if (request.method === "OPTIONS") return new Response("ok", {headers});
  if (origin && origin !== allowed && !origin.startsWith("http://localhost:") && !origin.startsWith("http://127.0.0.1:")) return Response.json({error:"Origin not allowed"},{status:403,headers});
  if (request.method !== "POST") return Response.json({error:"Method not allowed"},{status:405,headers});
  try {
    const body = await request.json();
    const name=String(body.name??"").trim(), email=String(body.email??"").trim().toLowerCase(), phone=String(body.phone??"").trim(), subject=String(body.subject??"").trim(), message=String(body.message??"").trim();
    if(name.length<2||name.length>120||!/^\S+@\S+\.\S+$/.test(email)||email.length>254||phone.replace(/\D/g,"").length<7||phone.length>25||subject.length<2||subject.length>160||message.length<5||message.length>5000){return Response.json({error:"Please enter valid contact details and a message."},{status:400,headers});}
    const url=Deno.env.get("SUPABASE_URL")!, raw=Deno.env.get("SUPABASE_SECRET_KEYS"), legacy=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const key=raw?(JSON.parse(raw).default??Object.values(JSON.parse(raw))[0]):legacy;
    if(!key) throw new Error("Supabase server key is not configured");
    const supabase=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
    const ip=request.headers.get("cf-connecting-ip")??request.headers.get("x-real-ip")??request.headers.get("x-forwarded-for")?.split(",")[0]?.trim()??"unknown";
    const fingerprint=await digest(`${ip.toLowerCase()}|${email}`);
    const {data:allowedByRateLimit,error:limitError}=await supabase.rpc("consume_public_rate_limit",{p_fingerprint:fingerprint,p_limit:5,p_window_seconds:1800});
    if(limitError) throw limitError;
    if(!allowedByRateLimit) return Response.json({error:"Too many enquiries from this connection. Please try again later."},{status:429,headers});
    const {data:enquiry,error:insertError}=await supabase.from("enquiries").insert({customer_name:name,customer_email:email,customer_phone:phone,subject,message,status:"new",source:"website"}).select("id").single();
    if(insertError) throw insertError;
    const mailKey=Deno.env.get("RESEND_API_KEY"), adminEmail=Deno.env.get("MOMENTA_ADMIN_EMAIL"), from=Deno.env.get("MOMENTA_EMAIL_FROM");
    if(mailKey&&adminEmail&&from){
      try{const mailResponse=await fetch("https://api.resend.com/emails",{method:"POST",headers:{Authorization:`Bearer ${mailKey}`,"Content-Type":"application/json"},body:JSON.stringify({from,to:[adminEmail],subject:`Momenta enquiry: ${subject}`,text:`${name}\n${email}\n${phone}\n\n${message}\n\nEnquiry ID: ${enquiry.id}`})});if(!mailResponse.ok)console.error("Admin notification email returned",mailResponse.status);}
      catch(error){console.error("Admin notification email failed",error instanceof Error?error.message:"unknown");}
    }
    return Response.json({ok:true,id:enquiry.id},{status:201,headers});
  }catch(error){console.error("Enquiry submit failed",error instanceof Error?error.message:"unknown");return Response.json({error:"Enquiry could not be submitted. Please try again or contact Momenta."},{status:500,headers});}
});
