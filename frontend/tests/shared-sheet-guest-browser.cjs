const {verifySharedFile} = require('./shared-word-guest-browser.cjs');
verifySharedFile('spreadsheet').catch(error=>{console.error(error);process.exitCode=1;});
