# The face model

`face_landmarker.task` finds a face in a camera picture, on the device. momus serves it itself.

| | |
|---|---|
| Source | <https://huggingface.co/litert-community/MediaPipe-FaceLandmarker/resolve/main/face_landmarker.task>, the address given by MediaPipe's page for the face landmarker, <https://developers.google.com/edge/mediapipe/solutions/vision/face_landmarker>, on 25 December 2026 |
| Licence | Apache License 2.0, as the model card that page links to states it (`license: apache-2.0`): <https://huggingface.co/litert-community/MediaPipe-FaceLandmarker>. The page itself names no licence for the model, only for its own text and code samples |
| Size | 3,758,596 bytes |
| SHA-256 | `64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff` |

The model card gives the same size and checksum. `tests/src/camera/faceLandmarker.test.ts` holds both.

The engine that runs the model is not kept here. `vite.config.ts` copies it, with its licence, from the
installed `@mediapipe/tasks-vision` package into `mediapipe/`.
