// An abort also bounds promises from adapters which do not cooperate with AbortSignal.
// Late results are consumed but cannot start another guarded stage.
export function beforeAbort(signal, fn) {
  signal?.throwIfAborted();
  if(!signal)return Promise.resolve().then(fn);
  return new Promise((resolve,reject)=>{
    const abort=()=>reject(signal.reason);
    signal.addEventListener('abort',abort,{once:true});
    Promise.resolve().then(()=>{signal.throwIfAborted();return fn();}).then(resolve,reject)
      .finally(()=>signal.removeEventListener('abort',abort));
  });
}
export function deadline(ms, parent=null) {
  const controller=new AbortController();
  const error=Object.assign(new Error('Slack answer deadline exceeded'),{name:'TimeoutError'});
  const started=performance.now();
  let budget=ms, timer=setTimeout(()=>controller.abort(error),ms);
  // Extend the original end time, never restart the clock or revive an aborted signal.
  const extendTo=totalMs=>{
    if(controller.signal.aborted || parent?.aborted || totalMs<=budget)return;
    budget=totalMs;
    clearTimeout(timer);
    timer=setTimeout(()=>controller.abort(error),Math.max(0,started+budget-performance.now()));
  };
  const signal=parent?AbortSignal.any([parent,controller.signal]):controller.signal;
  return {signal,extendTo,close(){clearTimeout(timer);controller.abort(error);}};
}
