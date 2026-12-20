// Grava no index.html o endereço do seu servidor multiplayer.
// Uso:  node tools/configurar-servidor.js wss://seu-servidor.onrender.com [caminho/do/index.html]
const fs=require('fs'),path=require('path');
const url=process.argv[2],file=process.argv[3]||path.join(__dirname,'..','index.html');
if(!/^wss?:\/\/[^\s']+$/.test(url||'')){console.error('Informe o endereço começando com ws:// ou wss://');process.exit(1)}
let s=fs.readFileSync(file,'utf8');const re=/const DNZ_SERVER_URL='[^']*';/;
if(!re.test(s)){console.error('Constante DNZ_SERVER_URL não encontrada em '+file);process.exit(1)}
fs.writeFileSync(file,s.replace(re,()=>"const DNZ_SERVER_URL='"+url+"';"));console.log('OK: '+file+' agora usa '+url);
