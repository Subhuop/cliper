'use strict';
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const {spawn,execFile} = require('node:child_process');
const run = require('node:util').promisify(execFile);
process.chdir(__dirname);
const config=JSON.parse(fs.readFileSync('config.json','utf8').replace(/^\uFEFF/,''));
if(fs.existsSync('.env')) process.loadEnvFile('.env');
fs.mkdirSync('clips',{recursive:true});
const queue=[], jobs=[], token=require('crypto').randomUUID();
let active=false, watchStatus='Replay folder is not configured';
async function peaks(file,duration,track){
  const p=spawn('ffmpeg',['-v','error','-i',file,'-map','0:a:'+track,'-vn','-ac','1','-ar','4000','-f','s16le','pipe:1']);
  const done=new Promise((resolve,reject)=>{p.on('error',reject);p.on('close',c=>c?reject(Error('Could not scan the selected audio track')):resolve())});
  done.catch(()=>{}); p.stderr.resume();
  let carry=Buffer.alloc(0), energy=0,count=0;
  const levels=[];
  for await(const chunk of p.stdout){
    const b=Buffer.concat([carry,chunk]); let i=0;
    for(;i+1<b.length;i+=2){energy+=b.readInt16LE(i)**2;
      if(++count===4000){levels.push(10*Math.log10(1+energy/count));energy=count=0}}
    carry=b.subarray(i);
  }
  await done;
  const ranked=levels.map((v,i)=>{
    const history=levels.slice(Math.max(0,i-180),i).filter(x=>x>35).sort((a,b)=>a-b);
    return {time:i,score:v-(history[Math.floor(history.length/2)]??v)};
  }).sort((a,b)=>b.score-a.score);
  const starts=[];
  for(const {time} of ranked){
    const s=Math.max(0,Math.min(duration-52,time-38));
    if(starts.every(x=>Math.abs(x-s)>=52)) starts.push(s);
    if(starts.length===5) break;
  }
  return starts.length?starts:[0];
}
async function analyze(dir,game,seconds){
 const audio=fs.readFileSync(path.join(dir,'voice.mp3')).toString('base64');
 const prompt='Listen to this gameplay audio. Game name: '+game+'. Return JSON with title including game name, score (1-10), hashtags (string), captions (array of {start,end,text}, numeric seconds relative to this audio, 2-3 words in Roman Hinglish, creator and friends only, skip game dialogue, censor profanity). Empty captions if no speech. Duration '+seconds;
 const response=await fetch('https://generativelanguage.googleapis.com/v1beta/models/'+encodeURIComponent(config.geminiModel)+':generateContent',{method:'POST',headers:{'x-goog-api-key':process.env.GEMINI_API_KEY,'Content-Type':'application/json'},body:JSON.stringify({contents:[{parts:[{text:prompt},{inline_data:{mime_type:'audio/mpeg',data:audio}}]}],generationConfig:{responseMimeType:'application/json'}}),signal:AbortSignal.timeout(120000)});
 if(!response.ok) throw Error('Gemini HTTP '+response.status);
 return JSON.parse((await response.json()).candidates[0].content.parts[0].text);
}
function stamp(t){return new Date(Math.round(t*1000)).toISOString().slice(11,23).replace('.',',')}
async function processJob(j){
 const probe=JSON.parse((await run('ffprobe',['-v','error','-show_streams','-show_format','-of','json',j.file])).stdout);
 const duration=Number(probe.format.duration);
 if(!Number.isFinite(duration)||duration<=0||!probe.streams.some(s=>s.codec_type==='video'))throw Error('A complete video file is required');
 const tracks=probe.streams.filter(s=>s.codec_type==='audio');
 const track=tracks[config.audioTrack]?config.audioTrack:0;
 const starts=j.mode==='recording'&&tracks.length?await peaks(j.file,duration,track):[Math.max(0,duration-50)];
 for(const start of starts){
 const seconds=Math.min(j.mode==='recording'?52:50,duration-start);
 const id=require('crypto').randomUUID(),dir=path.resolve('clips',id);
 fs.mkdirSync(dir);
 const args=['-v','error','-y','-ss',String(start),'-i',j.file,'-t',String(seconds)];
 let meta={title:config.game+' highlight',source:path.basename(j.file),start,score:null,hashtags:''};
 let subs='';
 if(process.env.GEMINI_API_KEY&&tracks.length){
 await run('ffmpeg',[...args,'-map','0:a:'+track,'-ac','1','-b:a','64k',path.join(dir,'voice.mp3')]);
 try{const a=await analyze(dir,config.game,seconds);
 const cues=(a.captions||[]).filter(c=>Number.isFinite(c.start)&&Number.isFinite(c.end)&&c.start>=0&&c.start<seconds&&c.end>c.start).map((c,i)=>[i+1,stamp(c.start)+' --> '+stamp(Math.min(c.end,seconds)),String(c.text).replace(/[<>\r\n]/g,' ')].join('\n'));
 if(cues.length){fs.writeFileSync(path.join(dir,'captions.srt'),cues.join('\n\n'));subs=",subtitles=captions.srt:force_style='FontSize=16,Alignment=2,MarginV=70,Outline=2'";}
 meta.title=String(a.title);meta.score=Math.min(10,Math.max(1,Number(a.score)))||null;meta.hashtags=String(a.hashtags||'');
 }finally{fs.unlinkSync(path.join(dir,'voice.mp3'))}
 }
 function crop(value){if(!value)return '';if(!/^\d+:\d+:\d+:\d+$/.test(value))throw Error('Crop must be width:height:x:y');return 'crop='+value+','}
 const fit='scale=1080:960:force_original_aspect_ratio=increase,crop=1080:960,setsar=1';
 const layout=config.faceCrop?'[0:v]'+crop(config.gameCrop)+fit+'[g];[0:v]'+crop(config.faceCrop)+fit+'[f];[g][f]vstack':'[0:v]'+crop(config.gameCrop)+'scale=1080:1920:force_original_aspect_ratio=decrease,pad=1080:1920:(ow-iw)/2:(oh-ih)/2,setsar=1';
 await run('ffmpeg',[...args,'-filter_complex',layout+',fps=30'+subs+'[v]','-map','[v]','-map','0:a:0?','-af','loudnorm=I=-14:TP=-1.5:LRA=11','-c:v','libx264','-preset','veryfast','-pix_fmt','yuv420p','-threads','2','-c:a','aac','-movflags','+faststart','clip.mp4'],{cwd:dir});
 fs.writeFileSync(path.join(dir,'info.json'),JSON.stringify(meta));}
}
async function add(file,mode){
 file=path.resolve(file);
 if(!fs.statSync(file).isFile()||!(/\.(mp4|mkv|mov|webm|flv|ts)$/i.test(file)))throw Error('Select a supported recording');
 const j={file,mode,status:'Queued'};queue.push(j);jobs.unshift(j);
 if(active)return;active=true;
 try{while(queue.length){const job=queue.shift();job.status='Processing';try{await processJob(job);job.status='Ready'}catch(e){job.status='Failed: '+e.message.slice(-500)}}}finally{active=false}
}
const seen=new Map();
function scan(initial=false){
 if(!config.replayFolder)return;
 try{for(const f of fs.readdirSync(config.replayFolder).filter(x=>/\.(mp4|mkv|mov)$/i.test(x))){
 const file=path.join(config.replayFolder,f),s=fs.statSync(file),old=seen.get(f);
 if(initial)seen.set(f,{size:s.size,done:true});
 else if(!old||s.size!==old.size)seen.set(f,{size:s.size,done:false});
 else if(!old.done&&s.size&&Date.now()-s.mtimeMs>5000){old.done=true;add(file,'replay').catch(console.error)}
 }watchStatus='Watching '+config.replayFolder}catch(e){watchStatus=e.message}
}
function clips(){return fs.readdirSync('clips').filter(id=>fs.existsSync(path.join('clips',id,'info.json'))).map(id=>({id,...JSON.parse(fs.readFileSync(path.join('clips',id,'info.json')))})).reverse()}
const server=http.createServer(async(req,res)=>{
 try{
 if(req.headers.host!=='127.0.0.1:8770'){res.writeHead(403).end();return}
 if(req.method==='GET'&&req.url==='/'){res.setHeader('Content-Type','text/html; charset=utf-8');return res.end(fs.readFileSync('index.html','utf8').replace('SESSION_TOKEN',token))}
 if(req.method==='GET'&&req.url==='/status'){return res.end(JSON.stringify({jobs:jobs.slice(0,10).map(j=>[path.basename(j.file),j.status]),clips:clips(),watchStatus,ai:!!process.env.GEMINI_API_KEY}))}
 if(req.method==='POST'&&req.url==='/add'&&req.headers['x-session']===token){
 let body='';for await(const b of req){body+=b;if(body.length>8192)throw Error('Path too long')}
 const {file}=JSON.parse(body);if(!path.isAbsolute(file)||!fs.existsSync(file)||!fs.statSync(file).isFile())throw Error('Enter the full path to an existing recording');
 if(!/\.(mp4|mkv|mov|webm|flv|ts)$/i.test(file))throw Error('Unsupported video format');
 add(file,'recording').catch(console.error);return res.end('Queued')}
 if(/^\/clips\/[a-f0-9-]{36}\.mp4$/.test(req.url)){
 const f=path.join('clips',req.url.slice(7,-4),'clip.mp4'); const size=fs.statSync(f).size;
 res.writeHead(200,{'Content-Type':'video/mp4','Content-Length':size});return fs.createReadStream(f).pipe(res)}
 res.writeHead(404).end()
 }catch(e){res.writeHead(400).end(e.message)}
});
if(require.main===module){scan(true);setInterval(scan,3000);server.listen(8770,'127.0.0.1',()=>{console.log('Open http://127.0.0.1:8770');if(process.platform==='win32')spawn('explorer.exe',['http://127.0.0.1:8770'])})}
module.exports={processJob,clips};
