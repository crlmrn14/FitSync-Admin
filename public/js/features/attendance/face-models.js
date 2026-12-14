// FitSync face recognition (browser side). Uses face-api.js (assets/face-api.min.js) with the models in assets/models/.
// The browser turns a face into 128 numbers; js/pages/face_match.js compares them with the enrolled members.
(function () {
  var MODELS = 'assets/models', ready = null;

  function load() {
    if (ready) return ready;
    ready = (async function () {
      var tf = faceapi.tf;
      // GPU first; without WebGL fall back to the plain CPU backend (slower, but needs nothing and works under the site's security policy)
      var gpu = false;
      try { gpu = await tf.setBackend('webgl'); } catch (e) { gpu = false; }
      if (!gpu) await tf.setBackend('cpu');
      await tf.ready();
      await Promise.all([
        faceapi.nets.tinyFaceDetector.loadFromUri(MODELS),
        faceapi.nets.faceLandmark68Net.loadFromUri(MODELS),
        faceapi.nets.faceRecognitionNet.loadFromUri(MODELS)
      ]);
      // warm up: the first run of each network compiles its GPU programs (1-3 s). Do it now, not on the first member.
      try {
        var c = document.createElement('canvas'); c.width = 320; c.height = 320;
        var x = c.getContext('2d'); x.fillStyle = '#888'; x.fillRect(0, 0, 320, 320);
        x.fillStyle = '#ddd'; x.beginPath(); x.ellipse(160, 160, 70, 90, 0, 0, 7); x.fill();
        await faceapi.detectAllFaces(c, new faceapi.TinyFaceDetectorOptions({ inputSize: 224, scoreThreshold: 0.1 }));
        await faceapi.detectAllFaces(c, new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.1 }));
        var f = document.createElement('canvas'); f.width = 150; f.height = 150; f.getContext('2d').drawImage(c, 85, 85, 150, 150, 0, 0, 150, 150);
        await faceapi.detectFaceLandmarks(f);
        await faceapi.computeFaceDescriptor(f);
      } catch (e) { /* warm-up is only a speed-up */ }
    })();
    ready.catch(function () { ready = null; });
    return ready;
  }

  // every face in an <img> or <video>, each with .detection.box, .detection.score and .descriptor (128 numbers)
  function detect(input, inputSize, score) {
    var o = new faceapi.TinyFaceDetectorOptions({ inputSize: inputSize || 320, scoreThreshold: score || 0.5 });
    return faceapi.detectAllFaces(input, o).withFaceLandmarks().withFaceDescriptors();
  }

  // fast: only where the faces are (no landmarks, no 128 numbers) - run on every camera frame
  function boxes(input, inputSize, score) {
    var o = new faceapi.TinyFaceDetectorOptions({ inputSize: inputSize || 224, scoreThreshold: score || 0.5 });
    return faceapi.detectAllFaces(input, o);
  }
  // the biggest face with its 128 numbers - run only when a face is ready to be recognised
  function describe(input, inputSize, score) {
    var o = new faceapi.TinyFaceDetectorOptions({ inputSize: inputSize || 320, scoreThreshold: score || 0.5 });
    return faceapi.detectSingleFace(input, o).withFaceLandmarks().withFaceDescriptor();
  }

  function dist(a, b) {
    var s = 0;
    for (var i = 0; i < a.length; i++) { var x = a[i] - b[i]; s += x * x; }
    return Math.sqrt(s);
  }

  function mean(list) {
    var out = new Array(128).fill(0);
    list.forEach(function (d) { for (var i = 0; i < 128; i++) out[i] += d[i] / list.length; });
    return out;
  }

  function post(url, fields) {
    var body = new URLSearchParams();
    Object.keys(fields).forEach(function (k) { body.append(k, fields[k]); });
    return fetch(url, { method: 'POST', body: body, credentials: 'same-origin', headers: { 'Accept': 'application/json' } })
      .then(function (r) { return r.json().catch(function () { return { ok: false, msg: 'Unexpected reply from the server (HTTP ' + r.status + ').' }; }); });
  }

  window.FitFace = { load: load, detect: detect, boxes: boxes, describe: describe, dist: dist, mean: mean, post: post };
})();
