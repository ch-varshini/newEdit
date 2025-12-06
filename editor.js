/* editor.js
   - Dictation (voice -> text)
   - Command recognition (voice commands)
   - Robust wrapMatchesInElement that allows stacked styling
   - Save functions (option 3): download .txt file containing HTML (so styles persist)
*/

/* ---------- helpers ---------- */
function escapeRegExp(s){ return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

/*
  wrapMatchesInElement(root, rawTarget, createSpanFn)
  - supports single-word (uses \b boundaries) and multi-word phrases
  - does not break existing styled spans; it will split/replace parent spans and preserve existing classes/styles
  - marks created spans with data-voice="true" to identify them
*/
function wrapMatchesInElement(root, rawTarget, createSpanFn){
  if(!rawTarget) return;
  let target = rawTarget.trim().replace(/^[\s\.,;:!?"'()-]+|[\s\.,;:!?"'()-]+$/g, '');
  if(!target) return;

  const escaped = escapeRegExp(target);
  const useWordBoundary = /^\w+$/.test(target);
  const regex = useWordBoundary ? new RegExp(`\\b${escaped}\\b`, 'gi') : new RegExp(escaped, 'gi');

  // collect nodes to process (text nodes or entire 'data-voice' spans)
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null, false);
  const toProcess = new Map();
  let node;
  while(node = walker.nextNode()){
    if(!node.nodeValue || !node.nodeValue.trim()) continue;
    const parentSpan = node.parentElement && node.parentElement.closest('[data-voice="true"]');
    if(parentSpan){
      if(!toProcess.has(parentSpan)) toProcess.set(parentSpan, { type:'span', el: parentSpan });
    } else {
      toProcess.set(node, { type:'text', node });
    }
  }

  for(const item of toProcess.values()){
    if(item.type === 'text'){
      const txtNode = item.node;
      const text = txtNode.nodeValue;
      regex.lastIndex = 0;
      let match;
      let lastIndex = 0;
      const frag = document.createDocumentFragment();
      let any = false;
      while((match = regex.exec(text)) !== null){
        any = true;
        if(match.index > lastIndex){
          frag.appendChild(document.createTextNode(text.slice(lastIndex, match.index)));
        }
        const newSpan = createSpanFn(match[0]);
        newSpan.setAttribute('data-voice','true');
        frag.appendChild(newSpan);
        lastIndex = regex.lastIndex;
      }
      if(any){
        if(lastIndex < text.length) frag.appendChild(document.createTextNode(text.slice(lastIndex)));
        txtNode.parentNode.replaceChild(frag, txtNode);
      }
    } else {
      const span = item.el;
      const existingClass = span.className || '';
      const existingStyle = span.getAttribute('style') || '';
      const fullText = span.textContent || '';
      regex.lastIndex = 0;
      let match;
      let lastIndex = 0;
      const frag = document.createDocumentFragment();
      let any = false;
      while((match = regex.exec(fullText)) !== null){
        any = true;
        if(match.index > lastIndex){
          frag.appendChild(document.createTextNode(fullText.slice(lastIndex, match.index)));
        }
        const created = createSpanFn(match[0]);
        created.setAttribute('data-voice','true');
        // carry existing classes/styles to newly created span so stacking is preserved
        if(existingClass){
          const classes = existingClass.trim().split(/\s+/);
          classes.forEach(c => { if(c) created.classList.add(c); });
        }
        if(existingStyle){
          const prev = created.getAttribute('style') || '';
          created.setAttribute('style', (prev ? prev + ';' : '') + existingStyle);
        }
        frag.appendChild(created);
        lastIndex = regex.lastIndex;
      }
      if(any){
        if(lastIndex < fullText.length) frag.appendChild(document.createTextNode(fullText.slice(lastIndex)));
        span.parentNode.replaceChild(frag, span);
      }
    }
  }
}

/* ---------- Manual editor: toolbar actions ---------- */
const manualEditor = document.getElementById('manual-text');
function formatManual(cmd){ document.execCommand(cmd, false, null); manualEditor.focus(); }
function changeColor(){ const c = prompt("Enter color name or hex code (e.g. red or #ff5733):"); if(c) document.execCommand('foreColor', false, c); manualEditor.focus(); }

manualEditor.addEventListener('paste', e => {
  e.preventDefault();
  const text = (e.clipboardData || window.clipboardData).getData('text/plain');
  document.execCommand('insertText', false, text);
});

/* apply styles from selects */
const fontSizeSelect = document.getElementById('font-size-select');
const fontFamilySelect = document.getElementById('font-family-select');

function applyStyleToSelectionOrEditor(styleObj, editorEl){
  const sel = window.getSelection();
  if(sel && sel.rangeCount > 0 && !sel.isCollapsed){
    const range = sel.getRangeAt(0);
    if(editorEl.contains(range.commonAncestorContainer)){
      const span = document.createElement('span');
      for(const k in styleObj) span.style[k] = styleObj[k];
      const frag = range.extractContents();
      span.appendChild(frag);
      range.insertNode(span);
      sel.removeAllRanges();
      const newRange = document.createRange();
      newRange.setStartAfter(span);
      sel.addRange(newRange);
      editorEl.focus();
      return;
    }
  }
  for(const k in styleObj) editorEl.style[k] = styleObj[k];
  editorEl.focus();
}

fontSizeSelect.addEventListener('change', ()=>{ const v = fontSizeSelect.value; if(v) applyStyleToSelectionOrEditor({ fontSize: v + 'px' }, manualEditor); });
fontFamilySelect.addEventListener('change', ()=>{ const f = fontFamilySelect.value; if(f) applyStyleToSelectionOrEditor({ fontFamily: f }, manualEditor); });

/* ---------- Save manual text (.txt with HTML inside) - Option 3 ---------- */
function saveManualText(){
  const html = manualEditor.innerHTML.trim();
  if(!html){ alert("Manual editor is empty."); return; }
  const filename = prompt("Enter file name to save:", "ManualText");
  if(!filename) return;
  const blob = new Blob([html], { type:'text/plain' }); // contains HTML inside
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = filename + '.txt'; document.body.appendChild(a); a.click();
  URL.revokeObjectURL(url); a.remove();
}

/* ---------- Voice dictation & command code ---------- */
const voiceEditor = document.getElementById('voice-text');
const micBtn = document.getElementById('mic-btn');
const completedBtn = document.getElementById('completed-btn');
const startEditBtn = document.getElementById('start-edit-btn');
const startEditContainer = document.getElementById('start-edit-container');
const voiceEditPanel = document.getElementById('voice-edit-panel');
const voiceTextDisplay = document.getElementById('voice-text-display');
const commandMicBtn = document.getElementById('command-mic-btn');
const commandFeedback = document.getElementById('command-feedback');

let recognition = null, commandRecognition = null;
let isMicOn = false, isCommandMicOn = false, editingMode = false;
let finalTranscript = "";

function clearVoiceEditor(){
  voiceEditor.innerText = "";
  voiceTextDisplay.innerHTML = "";
  finalTranscript = "";
  commandFeedback.textContent = "🎧 Waiting for command...";
}

/* dictation recognition (speech->text) */
if('webkitSpeechRecognition' in window || 'SpeechRecognition' in window){
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  recognition = new SR();
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.lang = 'en-US';

  recognition.onresult = function(event){
    let interim = "";
    for(let i = event.resultIndex; i < event.results.length; i++){
      const t = event.results[i][0].transcript;
      if(event.results[i].isFinal) finalTranscript += t.trim() + " ";
      else interim += t;
    }
    voiceEditor.innerText = (finalTranscript + interim).trim();
  };

  recognition.onerror = function(e){ console.warn("Recognition error", e); };
}

micBtn.addEventListener('click', ()=> {
  if(!recognition) return alert("Speech Recognition not supported in this browser.");
  if(!isMicOn){
    try{ recognition.start(); isMicOn = true; micBtn.classList.add('active'); micBtn.textContent = '⏹️'; } catch(e){ console.warn(e); }
  } else {
    recognition.stop(); isMicOn=false; micBtn.classList.remove('active'); micBtn.textContent = '🎤';
  }
});

completedBtn.addEventListener('click', ()=>{
  startEditContainer.style.display = 'block';
  startEditContainer.scrollIntoView({ behavior:'smooth' });
});

startEditBtn.addEventListener('click', ()=>{
  editingMode = true;
  voiceTextDisplay.innerHTML = finalTranscript.trim();
  voiceEditPanel.classList.add('active');
  voiceTextDisplay.focus();
  commandMicBtn.disabled = false;
  commandFeedback.textContent = "🎧 Ready for command.";
});

/* ---------- createSpan helper ---------- */
function createSpanWith(text){
  const s = document.createElement('span');
  s.textContent = text;
  return s;
}

/* ---------- applyCommand - supports stacking and uses new "make <phrase> <color>" format ---------- */
function applyCommand(raw){
  if(!editingMode || !raw) return;
  const heard = raw.trim();
  const cmd = heard.toLowerCase().trim();
  commandFeedback.textContent = "Heard: " + heard;

  // 1) A1: make <phrase> <color>   (e.g. "make apple red")
  let m = cmd.match(/^make\s+(.+?)\s+([#\w-]+)$/i);
  if(m){
    const target = m[1].trim();
    const color = m[2].trim();
    wrapMatchesInElement(voiceTextDisplay, target, t=>{
      const el = createSpanWith(t);
      // preserve stacking: don't wipe existing style if wrapMatches handles parent spans
      el.style.color = color;
      return el;
    });
    commandFeedback.textContent = `✅ Colored "${target}" → ${color}`;
    return;
  }

  // 2) bold <phrase>
  m = cmd.match(/^(?:bold|make bold|make)\s+(.+?)$/i);
  if(m){
    const target = m[1].trim();
    wrapMatchesInElement(voiceTextDisplay, target, t=>{
      const el = createSpanWith(t);
      el.classList.add('bold');
      return el;
    });
    commandFeedback.textContent = `✅ Bolded "${target}"`;
    return;
  }

  // 3) underline <phrase>
  m = cmd.match(/^(?:underline|make underlined|make underlined|make under)\s+(.+?)$/i);
  if(m){
    const target = m[1].trim();
    wrapMatchesInElement(voiceTextDisplay, target, t=>{
      const el = createSpanWith(t);
      el.classList.add('underline');
      return el;
    });
    commandFeedback.textContent = `✅ Underlined "${target}"`;
    return;
  }

  // 4) change fontsize to <number>
  m = cmd.match(/^(?:change|set)\s+(?:fontsize|font\s*size)\s+to\s+(\d+)(?:px)?$/i);
  if(m){
    const size = m[1] + 'px';
    voiceTextDisplay.style.fontSize = size;
    commandFeedback.textContent = `✅ Font size set to ${size}`;
    return;
  }

  // 5) change fontstyle to <name>
  m = cmd.match(/^(?:change|set)\s+(?:fontstyle|font\s*style)\s+to\s+(.+)$/i);
  if(m){
    const fontName = m[1].trim();
    voiceTextDisplay.style.fontFamily = fontName;
    commandFeedback.textContent = `✅ Font family set to ${fontName}`;
    return;
  }

  commandFeedback.textContent = "❌ Command not recognized";
}

/* ---------- command recognition (use final results only) ---------- */
if('webkitSpeechRecognition' in window || 'SpeechRecognition' in window){
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  commandRecognition = new SR();
  commandRecognition.continuous = true;
  commandRecognition.interimResults = true; // we'll only apply final results
  commandRecognition.lang = 'en-US';

  commandRecognition.onresult = function(event){
    for(let i = event.resultIndex; i < event.results.length; i++){
      const result = event.results[i];
      const t = result[0].transcript;
      if(result.isFinal){
        // apply only final results to avoid partial/duplicate modifications
        applyCommand(t);
      }
    }
  };

  commandRecognition.onerror = function(e){ console.warn("Command recognition error", e); };
}

commandMicBtn.addEventListener('click', ()=>{
  if(!editingMode){ alert("Click 'Start Editing' first."); return; }
  if(!commandRecognition) return alert("Speech Recognition not supported.");

  if(!isCommandMicOn){
    try{
      commandRecognition.start();
      isCommandMicOn = true;
      commandMicBtn.classList.add('active'); commandMicBtn.textContent = '⏹️';
      commandFeedback.textContent = "🎧 Listening for commands...";
    }catch(e){ console.warn(e); }
  } else {
    commandRecognition.stop();
    isCommandMicOn = false;
    commandMicBtn.classList.remove('active'); commandMicBtn.textContent = '🎤';
    commandFeedback.textContent = '⏹️ Stopped';
  }
});

/* enable command button when editingMode set */
const observer = new MutationObserver(()=>{ // safe fallback to enable button when panel appears
  if(voiceEditPanel.classList.contains('active')) commandMicBtn.disabled = false;
});
observer.observe(voiceEditPanel, { attributes:true, attributeFilter:['class'] });

/* ---------- Save voice edited text (.txt with HTML inside) ---------- */
function saveVoiceEditedText(){
  const html = voiceTextDisplay.innerHTML.trim();
  if(!html){ alert("Voice edited area is empty."); return; }
  const filename = prompt("Enter file name to save:", "VoiceEditedText");
  if(!filename) return;
  const blob = new Blob([html], { type:'text/plain' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = filename + '.txt'; document.body.appendChild(a); a.click();
  URL.revokeObjectURL(url); a.remove();
}
