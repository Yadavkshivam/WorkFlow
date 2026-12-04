const fs = require('fs');

function patchFile(filePath) {
  let content = fs.readFileSync(filePath, 'utf8');
  content = content.replace(/errorMsg\.split\(['"`]\\n['"`]\)\[0\]/g, '(typeof errorMsg === "string" ? errorMsg : String(errorMsg)).split("\\n")[0]');
  content = content.replace(/message\.split\(['"`]\\n['"`]\)\[0\]/g, '(typeof message === "string" ? message : String(message)).split("\\n")[0]');
  fs.writeFileSync(filePath, content);
  console.log(`Patched ${filePath}`);
}

patchFile('src/lib/execution/groq.ts');
patchFile('src/trigger/groq.ts');
