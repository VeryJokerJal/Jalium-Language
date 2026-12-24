// The native editor sends a UTF-8 JSON snapshot as base64. The bridge
// can only report job results to the activity which owns this WebView.
function notify(event) {
  if (event.image) event.image=encodeBytes(event.image)
  const message=JSON.stringify(event)
  if (window.webkit?.messageHandlers?.preview) window.webkit.messageHandlers.preview.postMessage(message)
  else window.Jalium.result(message)
}
const session=previewSession(notify)
window.startJob=base64=>{
  let id
  try {
    const command=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(base64),c=>c.charCodeAt(0))))
    id=command.id
    session.start(command)
  } catch(error) { notify({id,type:"error",message:error.message}) }
}
window.stopJob=session.stop
notify({type:"ready"})
