import {defineConfig} from 'vite';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
// The entry imports survey dynamically. Let the HTML preload scanner discover
// its hashed chunks and the map in the first response. Do not fetch works,
// vehicle-only dynamic imports, admin or auditorium assets at campus startup.
function campusPreload(){
  const files=['east-campus.geojson','opto-southeast.geojson','source-manifest.json'];
  const assets=[],urls={};
  return {
    name:'campus-preload', apply:'build',
    config(){
      for(const file of files){
        const source=readFileSync(new URL('./public/data/'+file,import.meta.url));
        const hash=createHash('sha256').update(source).digest('hex').slice(0,16);
        const fileName='assets/'+file.split('.')[0]+'-'+hash+'.json';
        assets.push({fileName,source});
        urls[file]='./'+fileName;
      }
      return {define:{__CAMPUS_DATA_URLS__:JSON.stringify(urls)}};
    },
    generateBundle(){
      for(const asset of assets)this.emitFile({type:'asset',...asset});
    },
    transformIndexHtml:{order:'post',handler(html,{bundle,path}){
      if(path!=='/index.html'||!bundle)return;
      const tags=[],seen=new Set();
      function preload(chunk){
        if(!chunk||chunk.type!=='chunk'||seen.has(chunk.fileName))return;
        seen.add(chunk.fileName);
        if(!html.includes('./'+chunk.fileName))tags.push({tag:'link',attrs:{rel:'modulepreload',crossorigin:true,href:'./'+chunk.fileName}});
        for(const file of chunk.imports)preload(bundle[file]);
        for(const css of chunk.viteMetadata?.importedCss||[]){
          if(!html.includes('./'+css))tags.push({tag:'link',attrs:{rel:'preload',as:'style',href:'./'+css,crossorigin:true}});
        }
      }
      preload(Object.values(bundle).find(c=>c.type==='chunk'&&c.facadeModuleId?.endsWith('/src/survey.js')));
      for(const file of files){
        tags.push({tag:'link',attrs:{rel:'preload',as:'fetch',crossorigin:true,href:urls[file]}});
      }
      return tags;
    }},
  };
}
export default defineConfig({plugins:[campusPreload()],base:'./',define:{__CAMPUS_BUILD__:JSON.stringify(process.env.VERCEL_GIT_COMMIT_SHA||process.env.CAMPUS_BUILD_ID||'local')},build:{target:['chrome89','safari15','firefox89'],chunkSizeWarningLimit:850,rollupOptions:{input:{campus:'index.html',admin:'admin.html',c118:'c118.html'}}},server:{host:'127.0.0.1'}});
