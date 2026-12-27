// Statically linked, read-only scene code and initial literals. The OS
// signs and maps it with the rest of the application.
.text
.p2align 4
#ifdef __APPLE__
.private_extern _jalSceneStart
.private_extern _jalSceneEnd
_jalSceneStart:
#else
.globl jalSceneStart, jalSceneEnd
.hidden jalSceneStart, jalSceneEnd
jalSceneStart:
#endif
.incbin "scene.jsc"
#ifdef __APPLE__
_jalSceneEnd:
#else
jalSceneEnd:
.section .note.GNU-stack,"",%progbits
#endif
