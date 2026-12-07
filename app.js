// Toda la lógica de Audio a Texto vive en este archivo.
// La voz se procesa en el dispositivo con Transformers.js y Whisper Tiny.
import { pipeline } from "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.2";

const MODELO = "Xenova/whisper-tiny"; // Tiny es multilingüe; tiny.en solo entiende inglés.
const FRECUENCIA = 16000;
const DURACION_FRAGMENTO = 28;
const MAX_BYTES = 50 * 1024 * 1024;
const MAX_SEGUNDOS = 30 * 60;

const archivoInput = document.querySelector("#archivo-audio");
const nombreArchivo = document.querySelector("#nombre-archivo");
const idiomaInput = document.querySelector("#idioma");
const botonGrabar = document.querySelector("#boton-grabar");
const botonDetener = document.querySelector("#boton-detener");
const cronometro = document.querySelector("#cronometro");
const botonTranscribir = document.querySelector("#boton-transcribir");
const estado = document.querySelector("#estado");
const progresoContenedor = document.querySelector("#progreso-contenedor");
const barraProgreso = document.querySelector("#progreso");
const textoProgreso = document.querySelector("#texto-progreso");
const textoResultado = document.querySelector("#texto-resultado");
const botonCopiar = document.querySelector("#boton-copiar");
const botonDescargar = document.querySelector("#boton-descargar");
const botonBorrar = document.querySelector("#boton-borrar");

let audioSeleccionado = null;
let transcriptor = null;
let grabador = null;
let flujoMicrofono = null;
let partesGrabacion = [];
let intervaloCronometro = null;
let inicioGrabacion = 0;
let trabajando = false;

// Cambia el mensaje visible y su color según el resultado.
function mostrarEstado(mensaje, tipo = "") {
  estado.textContent = mensaje;
  estado.className = "estado" + (tipo ? " " + tipo : "");
}

// Crea un pequeño respiro para que el navegador pueda actualizar la pantalla.
function cederTurno() {
  return new Promise((resolver) => setTimeout(resolver, 0));
}

function formatoTiempo(segundos) {
  const minutos = Math.floor(segundos / 60).toString().padStart(2, "0");
  const resto = Math.floor(segundos % 60).toString().padStart(2, "0");
  return minutos + ":" + resto;
}

function actualizarBotones() {
  botonTranscribir.disabled = !audioSeleccionado || trabajando || Boolean(grabador && grabador.state === "recording");
  botonGrabar.disabled = trabajando || Boolean(grabador && grabador.state === "recording");
  botonDetener.disabled = !grabador || grabador.state !== "recording";
  botonCopiar.disabled = !textoResultado.value.trim();
  botonDescargar.disabled = !textoResultado.value.trim();
}

function seleccionarAudio(blob, nombre) {
  audioSeleccionado = blob;
  nombreArchivo.textContent = nombre + " · " + (blob.size / (1024 * 1024)).toFixed(1) + " MB";
  mostrarEstado("Audio listo. Elige el idioma y toca “Transcribir audio”.");
  actualizarBotones();
}

// El campo permite esos formatos, aunque la decodificación depende del navegador.
archivoInput.addEventListener("change", () => {
  const archivo = archivoInput.files && archivoInput.files[0];
  if (!archivo) return;
  if (archivo.size > MAX_BYTES) {
    audioSeleccionado = null;
    nombreArchivo.textContent = "";
    mostrarEstado("El archivo es demasiado grande para este dispositivo. Prueba con uno menor de 50 MB.", "error");
    actualizarBotones();
    return;
  }
  seleccionarAudio(archivo, archivo.name);
});

// Captura voz con las mejoras de audio que el micrófono pueda ofrecer.
botonGrabar.addEventListener("click", async () => {
  if (!window.isSecureContext) {
    mostrarEstado("Para grabar, abre la app desde una dirección HTTPS (que comience con https://).", "error");
    return;
  }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) {
    mostrarEstado("Este navegador no permite grabar audio. Actualízalo o selecciona un archivo de audio.", "error");
    return;
  }
  try {
    flujoMicrofono = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
    });
    const opciones = {};
    if (typeof MediaRecorder.isTypeSupported !== "function") {
      // Algunos navegadores antiguos no ofrecen esta comprobación; usan su formato predeterminado.
    } else if (MediaRecorder.isTypeSupported("audio/webm;codecs=opus")) opciones.mimeType = "audio/webm;codecs=opus";
    else if (MediaRecorder.isTypeSupported("audio/mp4")) opciones.mimeType = "audio/mp4";
    else if (MediaRecorder.isTypeSupported("audio/ogg;codecs=opus")) opciones.mimeType = "audio/ogg;codecs=opus";
    grabador = new MediaRecorder(flujoMicrofono, opciones);
    partesGrabacion = [];
    grabador.addEventListener("dataavailable", (evento) => {
      if (evento.data && evento.data.size) partesGrabacion.push(evento.data);
    });
    grabador.addEventListener("stop", () => {
      const tipo = grabador.mimeType || "audio/webm";
      const blob = new Blob(partesGrabacion, { type: tipo });
      if (blob.size) seleccionarAudio(blob, "Grabación de voz");
      if (flujoMicrofono) flujoMicrofono.getTracks().forEach((pista) => pista.stop());
      flujoMicrofono = null;
      actualizarBotones();
    }, { once: true });
    grabador.start();
    inicioGrabacion = Date.now();
    cronometro.textContent = "00:00";
    intervaloCronometro = setInterval(() => {
      const segundos = (Date.now() - inicioGrabacion) / 1000;
      cronometro.textContent = formatoTiempo(segundos);
      if (segundos >= MAX_SEGUNDOS) detenerGrabacion();
    }, 500);
    nombreArchivo.textContent = "Grabando…";
    mostrarEstado("Grabando. Cuando termines, toca “Detener”.");
    actualizarBotones();
  } catch (error) {
    // Da una pista concreta para resolver los errores más comunes del micrófono.
    if (error && (error.name === "NotAllowedError" || error.name === "SecurityError")) {
      mostrarEstado("El permiso del micrófono está bloqueado. En la configuración del navegador, permite el micrófono para este sitio y vuelve a intentarlo.", "error");
    } else if (error && error.name === "NotFoundError") {
      mostrarEstado("No se encontró un micrófono. Conecta uno o selecciona un archivo de audio.", "error");
    } else if (error && (error.name === "NotReadableError" || error.name === "AbortError")) {
      mostrarEstado("El micrófono está ocupado o no responde. Cierra otras apps que lo usan y vuelve a intentarlo.", "error");
    } else if (error && error.name === "NotSupportedError") {
      mostrarEstado("Este navegador no pudo iniciar la grabación. Actualízalo o selecciona un archivo de audio.", "error");
    } else {
      mostrarEstado("No se pudo iniciar la grabación. Revisa los permisos del micrófono o selecciona un archivo de audio.", "error");
    }
    if (flujoMicrofono) flujoMicrofono.getTracks().forEach((pista) => pista.stop());
    flujoMicrofono = null;
  }
});

function detenerGrabacion() {
  if (grabador && grabador.state === "recording") grabador.stop();
  clearInterval(intervaloCronometro);
  intervaloCronometro = null;
  actualizarBotones();
}

botonDetener.addEventListener("click", detenerGrabacion);

// Descarga el modelo solo cuando haga falta; la caché del navegador ayuda en próximos usos.
async function prepararModelo() {
  if (transcriptor) return transcriptor;
  progresoContenedor.hidden = false;
  barraProgreso.removeAttribute("value"); // Estado indeterminado mientras inicia la descarga.
  textoProgreso.textContent = "Descargando el modelo, solo pasa la primera vez (usa wifi)";
  mostrarEstado("Preparando Whisper en este dispositivo…");
  transcriptor = await pipeline("automatic-speech-recognition", MODELO, {
    progress_callback: (dato) => {
      if (dato.status === "progress_total" && Number.isFinite(dato.progress)) {
        barraProgreso.value = dato.progress;
        textoProgreso.textContent = "Descargando el modelo, solo pasa la primera vez (usa wifi) · " + Math.round(dato.progress) + "%";
      }
    }
  });
  barraProgreso.value = 100;
  textoProgreso.textContent = "Modelo listo. En este navegador puede quedar guardado para la próxima vez.";
  return transcriptor;
}

// Decodifica formatos que admita el navegador y los convierte a 16 kHz mono.
async function convertirAmono16k(blob) {
  const ContextoAudio = window.AudioContext || window.webkitAudioContext;
  if (!ContextoAudio || !window.OfflineAudioContext) {
    throw new Error("Este navegador no ofrece las herramientas de audio necesarias. Prueba con Chrome, Edge o Safari actualizado.");
  }
  const contexto = new ContextoAudio();
  let buffer;
  try {
    const datos = await blob.arrayBuffer();
    buffer = await contexto.decodeAudioData(datos);
  } catch (error) {
    throw new Error("No se pudo abrir este audio. Puede que el formato o códec no sea compatible con el navegador.");
  } finally {
    if (contexto.close) await contexto.close().catch(() => {});
  }
  if (buffer.duration > MAX_SEGUNDOS) {
    throw new Error("El audio dura más de 30 minutos y podría ser demasiado pesado para este dispositivo.");
  }
  const marcos = Math.ceil(buffer.duration * FRECUENCIA);
  const contextoFueraLinea = new OfflineAudioContext(1, marcos, FRECUENCIA);
  const fuente = contextoFueraLinea.createBufferSource();
  fuente.buffer = buffer;
  fuente.connect(contextoFueraLinea.destination);
  fuente.start(0);
  const convertido = await contextoFueraLinea.startRendering();
  return convertido.getChannelData(0);
}

// Une los fragmentos respetando las palabras repetidas que la persona haya dicho.
function unirFragmentos(textos) {
  return textos.map((texto) => texto.trim()).filter(Boolean).join(" ").trim();
}

// Whisper trabaja con audio en trozos para mantener más manejable el uso de memoria.
botonTranscribir.addEventListener("click", async () => {
  if (!audioSeleccionado || trabajando) return;
  if (audioSeleccionado.size > MAX_BYTES) {
    mostrarEstado("El archivo es demasiado grande para este dispositivo. Prueba con uno menor de 50 MB.", "error");
    return;
  }
  trabajando = true;
  textoResultado.value = "";
  progresoContenedor.hidden = false;
  barraProgreso.value = 0;
  textoProgreso.textContent = "Preparando audio…";
  mostrarEstado("Transcribiendo… Puede tardar, especialmente en un teléfono.");
  actualizarBotones();
  try {
    const audio = await convertirAmono16k(audioSeleccionado);
    const cantidad = Math.ceil(audio.length / (FRECUENCIA * DURACION_FRAGMENTO));
    const motor = await prepararModelo();
    const transcripciones = [];
    const idioma = idiomaInput.value;
    for (let indice = 0; indice < cantidad; indice++) {
      const inicio = indice * DURACION_FRAGMENTO * FRECUENCIA;
      const final = Math.min(audio.length, inicio + DURACION_FRAGMENTO * FRECUENCIA);
      const trozo = audio.slice(inicio, final);
      const opciones = { task: "transcribe" };
      if (idioma !== "automatic") opciones.language = idioma;
      const respuesta = await motor(trozo, opciones);
      if (respuesta && respuesta.text) transcripciones.push(respuesta.text.trim());
      const avance = Math.round(((indice + 1) / cantidad) * 100);
      barraProgreso.value = avance;
      textoProgreso.textContent = "Fragmento " + (indice + 1) + " de " + cantidad + " · " + avance + "%";
      textoResultado.value = unirFragmentos(transcripciones);
      await cederTurno();
    }
    textoResultado.value = unirFragmentos(transcripciones);
    if (!textoResultado.value) {
      mostrarEstado("No se detectó voz en el audio. Prueba con una grabación más clara y con menos ruido.", "error");
    } else {
      mostrarEstado("Transcripción terminada. Revisa el texto antes de usarlo.", "exito");
    }
  } catch (error) {
    console.error(error);
    const mensaje = error && error.message ? error.message : "Ocurrió un problema al procesar el audio.";
    mostrarEstado(mensaje, "error");
  } finally {
    trabajando = false;
    actualizarBotones();
  }
});

botonCopiar.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(textoResultado.value);
    mostrarEstado("Texto copiado al portapapeles.", "exito");
  } catch (error) {
    textoResultado.focus();
    textoResultado.select();
    mostrarEstado("No se pudo copiar automáticamente. Mantén pulsado el texto seleccionado para copiarlo.", "error");
  }
});

botonDescargar.addEventListener("click", () => {
  const archivo = new Blob([textoResultado.value], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(archivo);
  const enlace = document.createElement("a");
  enlace.href = url;
  enlace.download = "transcripcion.txt";
  enlace.click();
  URL.revokeObjectURL(url);
});

botonBorrar.addEventListener("click", () => {
  if (grabador && grabador.state === "recording") detenerGrabacion();
  audioSeleccionado = null;
  textoResultado.value = "";
  archivoInput.value = "";
  nombreArchivo.textContent = "También puedes grabar desde aquí.";
  cronometro.textContent = "00:00";
  progresoContenedor.hidden = true;
  barraProgreso.value = 0;
  mostrarEstado("Selecciona un archivo o graba un audio para comenzar.");
  actualizarBotones();
});

textoResultado.addEventListener("input", actualizarBotones);
actualizarBotones();

