import process from 'node:process'

// Only the test driver can request cancellation. A Windows kill would bypass
// Matrix's signal handler, Job Object drain and execution-lock release.
process.once('message', (message) => {
  if (message === 'interrupt')
    process.emit('SIGINT')
})
process.channel.unref()
