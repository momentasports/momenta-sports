import { createClient } from "npm:@supabase/supabase-js@2";
function readKey(jsonName:string,legacyName:string){const raw=Deno.env.get(jsonName);if(raw){const x=JSON.parse(raw) as Record<string,string>;const k=x.default??Object.values(x)[0];if(k)return k;}const old=Deno.env.get(legacyName);if(old)return old;throw new Error(`Missing ${jsonName}`)}
const cors={"Access-Control-Allow-Headers":"apikey","Access-Control-Allow-Methods":"GET,OPTIONS","Vary":"Origin"};
Deno.serve(async req=>{const origin=req.headers.get("origin")??"",allowed=Deno.env.get("MOMENTA_SITE_ORIGIN")??"https://momentasports.in",headers={...cors,"Access-Control-Allow-Origin":allowed};if(req.method==="OPTIONS")return new Response("ok",{headers});if(origin&&origin!==allowed&&!origin.startsWith("http://localhost:")&&!origin.startsWith("http://127.0.0.1:"))return Response.json({error:"Origin not allowed"},{status:403,headers});if(req.method!=="GET")return Response.json({error:"Method not allowed"},{status:405,headers});
 try{const url=Deno.env.get("SUPABASE_URL")!;const db=createClient(url,readKey("SUPABASE_PUBLISHABLE_KEYS","SUPABASE_ANON_KEY"),{auth:{persistSession:false,autoRefreshToken:false}});const storageDb=createClient(url,readKey("SUPABASE_SECRET_KEYS","SUPABASE_SERVICE_ROLE_KEY"),{auth:{persistSession:false,autoRefreshToken:false}});const [gallery,packages,pricing,faqs,settings]=await Promise.all([
  db.from("gallery").select("id,image_url,storage_path,title,description,display_order,is_featured").eq("published",true).order("display_order"),
  db.from("packages").select("id,name,price,description,benefits,display_order").eq("active",true).order("display_order"),
  db.from("pricing").select("sport,start_time,end_time,rate,shuttle_required,resources!inner(resource_name)").eq("active",true),
  db.from("faqs").select("question,answer,display_order").eq("active",true).order("display_order"),
  db.from("website_settings").select("setting_key,setting_value").in("setting_key",["business_name","business_address","operating_hours","public_contact","whatsapp_number","maps_url","instagram_url","hero_headline","hero_description","hero_image"])
 ]);const err=gallery.error||packages.error||pricing.error||faqs.error||settings.error;if(err)throw err;
  const images=await Promise.all((gallery.data||[]).map(async image=>{if(!image.storage_path)return {...image,signed_url:image.image_url};const {data}=await storageDb.storage.from("momenta-gallery").createSignedUrl(image.storage_path,3600);return {...image,signed_url:data?.signedUrl||""};}));
  return Response.json({gallery:images,packages:packages.data||[],pricing:pricing.data||[],faqs:faqs.data||[],settings:Object.fromEntries((settings.data||[]).map(x=>[x.setting_key,x.setting_value]))},{headers});
 }catch(error){console.error("Public content load failed",error instanceof Error?error.message:"unknown");return Response.json({error:"Website content could not be loaded"},{status:500,headers});}
});
