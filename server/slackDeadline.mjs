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
  const timer=setTimeout(()=>controller.abort(error),ms);
  const signal=parent?AbortSignal.any([parent,controller.signal]):controller.signal;
  return {signal,close(){clearTimeout(timer);controller.abort(error);}};
}
