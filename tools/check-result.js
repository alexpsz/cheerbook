'use strict';
module.exports = function runCheck(check, failure) {
  try {
    process.exitCode = check(process.argv.slice(2));
  } catch (error) {
    console.error(failure ?? error.message);
    process.exitCode = 1;
  }
};
