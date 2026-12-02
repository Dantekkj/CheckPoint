const fs = require('node:fs');
const path = require('node:path');
const {DatabaseSync,backup}=require('node:sqlite');
const root=path.resolve(__dirname,'..');
if(fs.existsSync(path.join(root,'.env')))process.loadEnvFile(path.join(root,'.env'));
const {DB_PATH,BACKUP_DIR}=require('../backend/src/config');
(async()=>{
  if(!fs.existsSync(DB_PATH))throw new Error('Banco não encontrado.');
  fs.mkdirSync(BACKUP_DIR,{recursive:true});
  const destination=path.join(BACKUP_DIR,`checkpoint-${new Date().toISOString().replace(/[:.]/g,'-')}.sqlite`);
  const source=new DatabaseSync(DB_PATH,{readOnly:true});
  try{await backup(source,destination);}finally{source.close();}
  const copy=new DatabaseSync(destination,{readOnly:true});
  try{if(copy.prepare('PRAGMA integrity_check').get().integrity_check!=='ok')throw new Error('Backup inconsistente.');}finally{copy.close();}
  console.log(`Backup consistente e verificado: ${destination}`);
})().catch(e=>{console.error(e.message);process.exitCode=1;});
