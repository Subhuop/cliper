Stream Clipper for Windows
==========================
Requires Node.js 22.9+ and FFmpeg/ffprobe on PATH. Extract the entire ZIP, then double-click start-clipper.bat. Keep its console open. Review page: http://127.0.0.1:8770.

First run: paste an existing MP4 or MKV path into Scan recording. Audio analysis ranks one-second loudness changes against recent speech-level samples and picks up to five non-overlapping 52-second windows. This is a reaction detector. On mixed tracks, game sounds can trigger picks. Silent recordings yield a single tail clip. Completed MP4s and metadata are in clips.

OBS: set a 90-second replay buffer, assign a Save Replay hotkey, and start the buffer. In config.json set replayFolder to the recording folder, using forward slashes (C:/Videos/Replays). Restart the clipper. Press the OBS hotkey after a moment. New completed replays produce a Short from the last 50 seconds. Existing files are skipped when the app opens.

Layout: by default the whole game frame is visible on a vertical canvas. For a baked-in facecam, set faceCrop and gameCrop to width:height:x:y in source pixels. Select a gameplay rectangle excluding the camera. Both rectangles are center-cropped to fill their respective halves. Restart after configuration changes. Keep enough space for exports.

Optional AI: create a file named .env alongside app.cjs containing GEMINI_API_KEY=your_key. Supplying a key enables sending each candidate's audio to Google Gemini for Roman Hinglish captions, title, score and hashtags. Choose an audio-capable model available to your account in geminiModel. Set game to your actual game. audioTrack is zero-based; use 1 for isolated mic on track 2. The export always uses the first audio track for the full mix. Gemini estimates cue times. With no key, exports are uncaptioned. If Gemini fails, the queue shows the error; correct the configuration and rescan. No uploads to YouTube.
