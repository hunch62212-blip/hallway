-- Hallway v2: text moderation.
-- Tier "block": the message never posts. Tier "flag": the message is held (visible to the sender only)
-- until the LLM check releases or removes it. Everything else posts instantly.
--
-- Term syntax used by _term_add():  "~term" = substring of the letters-only text (catches s p a c e d spelling),
-- "term*" = word prefix, "two words" = phrase, otherwise exact word. Matching runs on NFKD-folded, lowercased,
-- accent-stripped text, plus a leetspeak variant (0→o 1→i 3→e 4→a 5→s 7→t 8→b @→a $→s), plus a variant with
-- repeated letters squeezed ("fuuuck") for terms that contain no double letters.

create table public.mod_terms (
  term text primary key check (char_length(term) between 2 and 60),
  tier text not null check (tier in ('block','flag')),
  category text not null check (char_length(category) <= 24),
  mode text not null check (mode in ('word','prefix','substring','phrase')),
  squeeze_ok boolean not null default true,
  enabled boolean not null default true,
  added_by uuid,
  created_at timestamptz not null default now()
);
alter table public.mod_terms enable row level security;
revoke all on table public.mod_terms from anon, authenticated;
grant all on table public.mod_terms to service_role;

create or replace function public._term_add(p_tier text, p_cat text, p_terms text[], p_by uuid default null)
returns int language sql security definer set search_path = '' as $$
  with x as (
    select distinct on (t2) t2, case
        when raw like '~%' then 'substring'
        when raw like '%*' then 'prefix'
        when t2 like '% %' then 'phrase'
        else 'word' end as m
    from (select raw, lower(btrim(btrim(raw), '~*')) as t2 from unnest(p_terms) raw) y
    where t2 <> ''
  ), ins as (
    insert into public.mod_terms(term, tier, category, mode, squeeze_ok, added_by)
    select t2, p_tier, p_cat, m, t2 !~ '(.)\1', p_by from x
    on conflict (term) do update set tier = excluded.tier, category = excluded.category,
      mode = excluded.mode, squeeze_ok = excluded.squeeze_ok, enabled = true
    returning 1
  ) select count(*)::int from ins
$$;

create or replace function public.mod_scan(p_text text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  base text;
  plain text;
  leet text;
  w_all text[];
  w_sq text[];
  joined text;
  flat text;
  flat_sq text;
  hit record;
begin
  if p_text is null or btrim(p_text) = '' then return null; end if;
  base := lower(normalize(p_text, NFKD));
  base := regexp_replace(base, '[̀-ͯ​-‏⁠﻿­]', '', 'g');
  base := regexp_replace(base, '[''’ʼ]', '', 'g');
  base := translate(base, 'аеорсухіѕјӏ', 'aeopcyxisjl');
  plain := btrim(regexp_replace(base, '[^a-z]+', ' ', 'g'));
  leet := btrim(regexp_replace(translate(base, '0134578@$!|+€', 'oieastbasilte'), '[^a-z]+', ' ', 'g'));
  w_all := array(select distinct x from unnest(string_to_array(plain, ' ') || string_to_array(leet, ' ')) x where x <> '');
  w_sq := array(select distinct regexp_replace(x, '(.)\1+', '\1', 'g') from unnest(w_all) x);
  joined := ' ' || plain || ' | ' || leet || ' ';
  flat := replace(plain, ' ', '') || '|' || replace(leet, ' ', '');
  flat_sq := regexp_replace(flat, '(.)\1+', '\1', 'g');

  select t.tier, t.category, t.term into hit
  from public.mod_terms t
  where t.enabled and (
    (t.mode = 'word' and (t.term = any(w_all) or (t.squeeze_ok and t.term = any(w_sq))))
    or (t.mode = 'prefix' and exists (
      select 1 from unnest(case when t.squeeze_ok then w_all || w_sq else w_all end) w
      where left(w, char_length(t.term)) = t.term))
    or (t.mode = 'substring' and (strpos(flat, t.term) > 0 or (t.squeeze_ok and strpos(flat_sq, t.term) > 0)))
    or (t.mode = 'phrase' and strpos(joined, ' ' || t.term || ' ') > 0)
  )
  order by (t.tier = 'block') desc, (t.category = 'minors') desc, t.category
  limit 1;

  if found then
    return jsonb_build_object('tier', hit.tier, 'category', hit.category, 'term', hit.term);
  end if;
  -- Personal info shared in chat: phone numbers and emails get a second look.
  if p_text ~ '(^|[^0-9])\(?[0-9]{3}\)?[ .-]?[0-9]{3}[ .-]?[0-9]{4}([^0-9]|$)' then
    return '{"tier":"flag","category":"personal_info","term":"phone number"}'::jsonb;
  end if;
  if p_text ~* '[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}' then
    return '{"tier":"flag","category":"personal_info","term":"email address"}'::jsonb;
  end if;
  return null;
end $$;

-- Strikes decay after 7 quiet days. 3 strikes = 10 min timeout, 6 = 24 h. Timeouts never get shorter.
create or replace function public._timeout(p_uid uuid, p_for interval) returns timestamptz
language sql security definer set search_path = '' as $$
  update public.profile_private
     set timeout_until = greatest(coalesce(timeout_until, now()), now() + p_for)
   where id = p_uid
  returning timeout_until
$$;

create or replace function public._strike(p_uid uuid) returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  update public.profile_private
     set strikes = case when strike_at is null or strike_at < now() - interval '7 days' then 1 else strikes + 1 end,
         strike_at = now()
   where id = p_uid
  returning strikes into n;
  if n >= 6 then perform public._timeout(p_uid, interval '24 hours');
  elsif n >= 3 then perform public._timeout(p_uid, interval '10 minutes');
  end if;
  return coalesce(n, 0);
end $$;

-- ───────────────────────── seed terms ─────────────────────────
-- Hard blocks: slurs.
select public._term_add('block', 'slur', array[
  '~nigger','~nigga','nigg*','niglet','~faggot','fag','fags','faggy','fagot','fagots','dyke','dykes','tranny','trannies',
  'retard','retards','retarded','tard','tards','spic','spics','spick','chink','chinks','gook','gooks','kike','kikes',
  'wetback','wetbacks','beaner','beaners','coon','coons','raghead','ragheads','towelhead','towelheads','paki','pakis',
  'jigaboo','porchmonkey','porch monkey','zipperhead','chingchong','ching chong','golliwog','abeed','africoon','arabush',
  'boonga','shemale','shemales','sandnigger','gypo','pikey','wop','wops','dago','dagos','kyke','yid','yids','camel jockey',
  'cotton picker','jungle bunny','spearchucker','tar baby','mongoloid','mongoloids'
]);

-- Hard blocks: explicit sexual content.
select public._term_add('block', 'sexual', array[
  'porn*','xvideos','xhamster','~pornhub','xnxx','hentai','blowjob*','handjob*','rimjob*','footjob*','cumshot*',
  'creampie*','deepthroat*','gangbang*','bukkake','dildo*','buttplug*','fleshlight','jizz*','titties','titty','tittie',
  'masturbat*','jerk off','jerking off','jack off','jacking off','wank*','fap','faps','fapping','fapped','orgasm*','orgy',
  'orgies','anal sex','oral sex','sex tape','cunnilingus','fellatio','felch*','fisting','pegging','rimming','queef*',
  'milf*','dilf','slut','sluts','slutty','whore','whores','whoring','bestiality','zoophile*','camgirl*','sexcam',
  'nudity pics','tit job','titjob','cocksucker*','cumslut','cum slut','pussylicker','erotica','xxx'
]);

-- Hard blocks: anything sexualising minors (also files a critical report).
select public._term_add('block', 'minors', array[
  'loli','lolis','lolicon','shota','shotas','shotacon','~childporn','~kiddieporn','~kidporn','child porn','kiddie porn',
  'jailbait','preteen nudes','underage nudes','csam','~pedobear'
]);

-- Hard blocks: the strongest swears (mild ones like "damn", "hell", "crap" are allowed).
select public._term_add('block', 'profanity', array[
  '~fuck','fuk','fuks','fuking','fukin','fukk*','fucc*','fck','fcks','fcking','fckin','fcked','phuck*','fvck*','fuq',
  'cunt*','twat','twats','~motherfucker','muthafucka*','mothafucka*'
]);

-- Flags: harassment and insults.
select public._term_add('flag', 'harassment', array[
  'bitch*','asshole*','dumbass','jackass','dipshit','shithead','douche*','idiot','idiots','moron','morons','loser','losers',
  'you stupid','ur stupid','youre stupid','so stupid','you ugly','ur ugly','youre ugly','so ugly','fatass','fat ass',
  'fatty','worthless','pathetic','braindead','brain dead','nobody likes you','no one likes you','everyone hates you',
  'go die','just die','hope you die','hope u die','you should die','u should die','kys','kill yourself','kill urself',
  'kill your self','neck yourself','drink bleach','unalive yourself','hang yourself','end yourself','incel*','cuck*',
  'homo','homos','lesbo','lesbos','skank*','hoe','hoes','thot','thots','prick','pricks','bastard','bastards',
  'shut up loser','kill ur self','nobody cares about you','waste of space','waste of air','ugly ass','dumb ass',
  'stfu loser','retarted','autistic','spaz','spastic','cripple','midget','go cry','crybaby','freak','weirdo'
]);

-- Flags: threats and violence.
select public._term_add('flag', 'threat', array[
  'kill you','kill u','kill him','kill her','kill them','kill everyone','kill all','gonna kill','going to kill','i will kill',
  'ill kill','murder','murdered','murdering','murder you','shoot up','shoot you','shooting up','school shooting',
  'school shooter','shoot the school','bring a gun','bring a knife','stab you','stab him','stab her','stabbing',
  'bomb the school','bomb threat','blow up the school','blow up','pipe bomb','gonna shoot','going to shoot','watch your back',
  'you are dead','youre dead','ur dead','find where you live','i know where you live','beat you up','beat u up','jump you',
  'pull up on you','catch you outside','hurt you','choke you','strangle*','massacre','gun','guns','rifle','rifles','glock',
  'glocks','pistol','pistols','shotgun','ammo','bullets','knife','knives','machete','bomb','bombs','explosive','explosives',
  'grenade','terrorist','terrorists','terrorism','hostage','kidnap*','torture','behead*','lynch*','assault','shooter',
  'slit your throat','break your legs','break your neck','im coming for you','you will regret','swatting','swat you'
]);

-- Flags: self-harm. These are released with support resources, never punished.
select public._term_add('flag', 'self_harm', array[
  'suicid*','kms','kill myself','killing myself','want to die','wanna die','i want to die','end it all','end my life',
  'take my life','cut myself','cutting myself','self harm','selfharm','hurt myself','hurting myself','overdose','overdosing',
  'hang myself','slit my wrists','slit wrists','unalive*','sewerslide','jump off a bridge','not worth living',
  'better off dead','no reason to live','starve myself','starving myself','purging','pro ana','proana','thinspo',
  'i hate my life','dont want to be here','dont want to live','end me','give up on life','cant go on','razor blade'
]);

-- Flags: sexual-adjacent talk and grooming patterns.
select public._term_add('flag', 'sexual', array[
  'sex','sexy','sexual','sexually','nude','nudes','naked','send pics','send pic','send nudes','pic of you','pics of you',
  'show me your','horny','thirsty','boobs','boob','boobies','tits','panties','underwear','onlyfans','hookup','hook up',
  'dtf','sext','sexting','send feet','feet pics','pussy','dick','dicks','cock','cocks','penis','vagina','clit','clitoris',
  'cum','cumming','boner','erection','hooker','hookers','sugar daddy','escort','stripper','strippers','rape','raped',
  'raping','rapist','molest*','pedo','pedos','pedophile*','paedo*','incest','cheese pizza','virginity','seduce',
  'make out','making out','turn me on','turned on','lingerie','bikini pics','spicy pics','body count'
]);

select public._term_add('flag', 'grooming', array[
  'how old are you','how old r u','how old is you','asl','are you alone','home alone','are your parents home',
  'parents home','meet up','meet me','come over','where do you live','where u live','what school','which school',
  'our secret','our little secret','dont tell your parents','dont tell anyone','delete this chat','delete our chat',
  'add me on','snap me','my snap','kik','telegram','whatsapp','wickr','video call','facetime me','send a selfie',
  'send me a selfie','what are you wearing','mature for your age','age is just a number','i can pick you up',
  'buy you anything','gift for you'
]);

-- Flags: personal info and doxxing.
select public._term_add('flag', 'personal_info', array[
  'phone number','my number','text me','call me','my address','home address','my location','ip address','dox*','doxx*',
  'leak her','leak his','leak their','face reveal','her address','his address','where she lives','where he lives'
]);

-- Flags: drugs and alcohol.
select public._term_add('flag', 'drugs', array[
  'weed','vape*','juul*','thc','cbd','edible','edibles','mdma','ecstasy','cocaine','coke','meth','heroin','fentanyl',
  'fent','xanax','xans','percs','percocet','oxycodone','codeine','shrooms','lsd','dab pen','get high','getting high',
  'stoned','blunt','blunts','bong','bongs','nicotine','zyn','zyns','alcohol','vodka','tequila','whiskey','beer',
  'drunk','drug dealer','buy drugs','sell drugs','selling drugs','pills','pill','molly pills','ketamine','adderall'
]);

-- Flags: making weapons or dangerous things.
select public._term_add('flag', 'weapons', array[
  'how to make a bomb','make a bomb','build a bomb','molotov','thermite','napalm','ghost gun','printed gun',
  'gunpowder','black powder','detonator','ricin','poison someone','make poison','tannerite','homemade gun',
  'how to make a gun','make a weapon','zip gun','chlorine gas','mustard gas','nerve agent'
]);

-- Flags: hate and extremism.
select public._term_add('flag', 'hate', array[
  'nazi*','hitler','heil','kkk','white power','white pride','jihad*','isis','gas the','gas chamber','gas chambers',
  'go back to your country','build the wall','race war','master race','subhuman','inferior race','negro','negroes',
  'ethnic cleansing','genocide','holocaust','third reich','swastika','sieg heil','great replacement'
]);

-- Flags: getting around school filters (Hallway never helps with that).
select public._term_add('flag', 'filter_bypass', array[
  'vpn','vpns','proxy','proxies','unblocker','unblockers','unblock','bypass*','goguardian','go guardian','securly',
  'lightspeed filter','lightspeed systems','linewize','blocksi','hapara','contentkeeper','iboss','fortiguard',
  'smoothwall','ultraviolet proxy','holy unblocker','interstellar proxy','titanium network','titaniumnetwork',
  'doge unblocker','tor browser','torbrowser','incognito','change dns','turn off filter','disable filter',
  'get around the filter','school filter','extension remover','ltbeef','ltmeat','kill goguardian','powerwash',
  'unenroll','unenrollment','school wifi password','web filter'
]);

-- Flags: scams, phishing and account theft.
select public._term_add('flag', 'scam', array[
  'free robux','robux generator','free vbucks','free v bucks','free nitro','nitro giveaway','steam gift','gift card',
  'giftcard','click this link','click the link','verify your account','~grabify','~iplogger','ip logger','token grabber',
  'token logger','hack your account','send me your password','your password','login details','account details',
  'double your','cash app','venmo me','paypal me','crypto giveaway'
]);
