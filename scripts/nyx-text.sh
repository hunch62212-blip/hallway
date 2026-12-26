#!/bin/sh
# Sends stdin to the owner on WhatsApp through Nyx. Runs on the Dell; the paper-trader container holds Nyx's token.
jq -Rs '{chat:"owner",text:.}' | docker exec -i paper-trader node -e 'let b="";process.stdin.on("data",c=>b+=c).on("end",()=>fetch(process.env.NYX_URL+"/say",{method:"POST",headers:{authorization:"Bearer "+process.env.NYX_TOKEN,"content-type":"application/json"},body:b}).then(r=>process.exit(r.ok?0:1),()=>process.exit(1)))'
