Feature: Pure-Go video export of animated frames (MP4/WebM AV1, GIF, WebP)
  As a designer or MCP agent working with animated frames
  I want to export animated frames to GIF, animated WebP, MP4 (AV1), and WebM (AV1) via MCP, HTTP API, and the Export dialog
  So that animations can be shared and inspected reliably without ffmpeg or Chromium

  # Code evidence (PR #755):
  # - packages/core/src/animation.ts & server/internal/core/animation.go
  #   (PlanFrameAnimationVideo, FrameAnimationDocAt, VIDEO_MIN_FPS=1..60, VIDEO_MAX_FRAMES=300, VIDEO_MAX_SIDE=1920)
  # - server/internal/export/video.go (ExportVideo: pure-Go AV1 MP4/WebM, GIF89a, animated WebP)
  # - server/internal/server/video.go (GET /api/video with Content-Type, Content-Disposition, X-Paprika-Video)
  # - server/internal/server/mcp.go & server/contract/mcp.json
  #   (render_screenshot formats mp4/webm/gif/animated-webp, fps, loop, path)
  # - apps/web/src/components/frontends/export-dialog/video-panel.tsx & animation-timeline.tsx
  #   (Exportar vídeo button in timeline, Vídeo tab in Exportar dialog, 300-frame cap guard)

  Background:
    Given the Paprika server is running with the "demo" fixture
    And the canvas is open on the home page

  @video-export @smoke @mcp
  Scenario: Export animated frame to GIF and animated WebP with valid headers and multi-frame payloads
    Given an animated frame "PulseCard" of size 96x64 with duration 400 ms exists on the canvas
    When the agent exports animated frame "PulseCard" via MCP render_screenshot as "gif" at 10 fps with loop disabled
    Then the MCP video export succeeds with format "gif", mimeType "image/gif", 4 frames, 10 fps, 400 ms duration, and loop "false"
    And the inline video payload has valid multi-frame GIF89a bytes
    When the agent exports animated frame "PulseCard" via HTTP video API as "animated-webp" at 10 fps
    Then the HTTP video export succeeds with status 200, content-type "image/webp", and video header "96x64;frames=4;fps=10;durationMs=400"
    And the HTTP video payload has valid multi-frame animated WebP bytes

  @video-export @smoke @mcp
  Scenario: Export animated frame to pure-Go MP4 and WebM AV1 containers inline and to disk
    Given an animated frame "MotionCard" of size 96x64 with duration 400 ms exists on the canvas
    When the agent exports animated frame "MotionCard" via MCP render_screenshot as "mp4" at 10 fps
    Then the MCP video export succeeds with format "mp4", mimeType "video/mp4", 4 frames, 10 fps, 400 ms duration, and loop "true"
    And the inline MP4 resource has valid faststart AV1 ISO BMFF headers
    When the agent exports animated frame "MotionCard" via MCP render_screenshot as "webm" at 10 fps to path "bdd-motion.webm"
    Then the MCP video export succeeds with format "webm", mimeType "video/webm", 4 frames, 10 fps, 400 ms duration, and loop "true"
    And the saved WebM file on disk has valid EBML and V_AV1 headers
    When the agent exports animated frame "MotionCard" via HTTP video API as "mp4" at 10 fps
    Then the HTTP video export succeeds with status 200, content-type "video/mp4", and video header "96x64;frames=4;fps=10;durationMs=400"
    And the HTTP video payload has valid faststart AV1 ISO BMFF headers

  @video-export @mcp
  Scenario: Validation rejects invalid video export parameters cleanly without modifying the document
    Given an animated frame "SafeCard" of size 96x64 with duration 400 ms exists on the canvas
    And the video export document snapshot was recorded
    When invalid HTTP video export requests are sent for format "avi", missing root, missing frame "no-such-frame", non-frame node "SafeCardBox", fps 120, and scale 5
    Then every invalid HTTP video export request returns status 400 with an actionable error message
    When invalid MCP render_screenshot video requests are sent for format "avi", missing frame "no-such-frame", fps 120, and fps on "png"
    Then every invalid MCP video export request is rejected with an actionable error message
    And the document remains unmodified after rejected video export requests

  @video-export @mcp
  Scenario: Export exceeding the 300-frame video cap is rejected via HTTP and MCP without modifying the document
    Given an animated frame "LongClip" of size 64x64 with duration 15000 ms exists on the canvas
    And the video export document snapshot was recorded
    When the agent requests HTTP video export of "LongClip" as "mp4" at 24 fps
    Then the last HTTP video export fails with status 400 and error mentioning "300"
    When the agent requests MCP render_screenshot of "LongClip" as "mp4" at 24 fps
    Then the last MCP video export fails with an error mentioning "300"
    And the document remains unmodified after rejected video export requests

  @video-export
  Scenario: Export dialog video controls switch formats, preview metadata, and download a valid animated file
    Given an animated frame "UiClip" of size 96x64 with duration 400 ms exists on the canvas
    When the user opens the animation timeline and clicks Export video
    Then the Export dialog opens on the Video tab with summary containing "UiClip.mp4"
    When the user switches the video export format to "WebM (AV1)"
    Then the video export summary updates to contain "UiClip.webm" and the submit button names ".webm"
    When the user switches the video export format to "Animated GIF" and sets FPS to 12
    Then the video export summary updates to contain "UiClip.gif" and "12 fps"
    When the user triggers the video export download from the dialog
    Then a valid "UiClip.gif" file with GIF89a header is downloaded

  @video-export
  Scenario: Export dialog video tab warns and disables export when frames exceed the 300-frame cap
    Given an animated frame "LongUiClip" of size 64x64 with duration 15000 ms exists on the canvas
    When the user opens the animation timeline and clicks Export video
    Then the Export dialog opens on the Video tab with a 300-frame cap warning and disabled export button
    When the user sets video export FPS to 12
    Then the 300-frame cap warning clears and the video export button is enabled
