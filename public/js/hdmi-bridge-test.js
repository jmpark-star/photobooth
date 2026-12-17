// Local stream diagnostics only. No image data leaves the browser.
const $ = id => document.getElementById(id);
const output = $('status');
const canvas = $('preview');
const button = $('test');
const input = $('url');
const direct = $('direct');
const MAX_BUFFER = 12 * 1024 * 1024;

function streamUrl() {
  const u = new URL(input.value.trim());
  if (u.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(u.hostname) || u.username || u.password) {
    throw new Error('태블릿 내부의 HTTP localhost 또는 127.0.0.1 주소만 입력하세요.');
  }
  return u.href;
}
input.addEventListener('input', () => {
  try { direct.href = streamUrl(); }
  catch { direct.removeAttribute('href'); }
});
direct.addEventListener('click', e => {
  try { direct.href = streamUrl(); } catch (err) { e.preventDefault(); output.textContent = err.message; }
});

function marker(bytes, start, a, b) {
  for(let i=start; i+1<bytes.length; i++) if (bytes[i]===a && bytes[i+1]===b) return i;
  return -1;
}

async function test() {
  button.disabled = true;
  canvas.hidden = true;
  canvas.width = canvas.height = 1;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  let reader, frames = 0;
  let last = '';
  try {
    const url = streamUrl();
    output.textContent = '로컬 스트림에 연결하는 중… 브라우저 권한 팝업이 있으면 허용하세요.';
    const response = await fetch(url, {mode:'cors', credentials:'omit', targetAddressSpace:'loopback', cache:'no-store', redirect:'error', signal:controller.signal});
    if(!response.ok) throw new Error('중계 앱 응답 HTTP '+response.status);
    const type = response.headers.get('Content-Type') || '';
    if (!/multipart\/x-mixed-replace|image\/jpeg/i.test(type)) throw new Error('영상 주소가 아닌 응답입니다: '+(type || '알 수 없음')+' — /stream 등 MJPEG 주소를 확인하세요.');
    if (!response.body) throw new Error('브라우저가 스트리밍 응답을 지원하지 않아요.');
    reader = response.body.getReader();
    let pending = new Uint8Array(0);
    const start = performance.now();
    while (frames < 5) {
      const {value,done} = await reader.read();
      if (done) break;
      const joined = new Uint8Array(pending.length+value.length);
      joined.set(pending); joined.set(value,pending.length); pending=joined;
      let soi;
      while ((soi=marker(pending,0,255,216))>=0) {
        if(soi) pending=pending.slice(soi);
        const eoi=marker(pending,2,255,217);
        if(eoi<0) break;
        const jpeg=pending.slice(0,eoi+2);
        pending=pending.slice(eoi+2);
        const bmp=await createImageBitmap(new Blob([jpeg],{type:'image/jpeg'}));
        try {
          canvas.width=Math.min(640,bmp.width);
          canvas.height=Math.max(1,Math.round(canvas.width*bmp.height/bmp.width));
          const ctx=canvas.getContext('2d');
          ctx.drawImage(bmp,0,0,canvas.width,canvas.height);
          ctx.getImageData(0,0,1,1); // prove pixels can be read, not just displayed
          frames++;
          last=bmp.width+' × '+bmp.height;
          canvas.hidden=false;
          output.textContent='영상 프레임 '+frames+'개 읽기 성공 · '+last+'\n캐논 화면인지 확인하세요.';
        } finally {bmp.close();}
        if(frames>=5) break;
      }
      if(marker(pending,0,255,216)<0) pending=pending.slice(-1);
      if(pending.length>MAX_BUFFER) throw new Error('유효한 JPEG 프레임을 찾지 못했어요.');
    }
    if(frames>=5) {
      output.textContent='성공! 연속 영상 '+frames+'프레임 읽기 및 캔버스 픽셀 추출 가능.\n해상도 '+last+' · '+((performance.now()-start)/1000).toFixed(1)+'초 동안 확인\n이 화면을 캡처해서 보내주세요.';
    } else if(frames>0) {
      output.textContent='일부 성공: '+frames+'프레임 읽기 가능. 연속 MJPEG 스트림인지 확인이 필요해요.';
    } else throw new Error('응답은 받았지만 JPEG 영상 프레임이 없어요.');
  } catch (e) {
    output.textContent = frames>0 ? '일부 성공: '+frames+'프레임을 읽었지만 연속 영상 확인에 실패했어요.\n'+e.message
      : (e.name==='AbortError' ? '시간 초과: 중계 앱이 계속 실행 중인지, MJPEG 주소가 맞는지 확인하세요.'
      : e instanceof TypeError ? '연결 실패: CORS 제한, 로컬 네트워크 권한, 또는 중계 앱 종료 가능성이 있어요.\n[주소 직접 열기]에서 영상이 보이는지도 확인해주세요.'
      : '실패: '+e.message);
  } finally {
    clearTimeout(timer);
    controller.abort();
    reader?.cancel().catch(()=>{});
    button.disabled=false;
  }
}
button.addEventListener('click',test);
