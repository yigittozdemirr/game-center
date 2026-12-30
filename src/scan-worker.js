// Reads the launchers' records and the ROM folders in a worker thread, so the window never freezes while scanning
const { parentPort, workerData } = require('worker_threads');
const { scanPlatforms } = require('./scanner');
const { scanRoms } = require('./emulators');

scanPlatforms().then((platform) => parentPort.postMessage({ platform, roms: workerData.emulators.flatMap(scanRoms) }));
