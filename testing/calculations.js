'use strict';
/* Testing: pure numeric battery-test calculations. */
function peukertC20(nominalAh, currentA, peukertK, hours) {
  return Math.pow(currentA, peukertK) * hours / Math.pow(nominalAh / 20, peukertK - 1);
}
function massLossPct(nominalKg, measuredKg) {
  return nominalKg > 0 && !isNaN(measuredKg) ? ((nominalKg - measuredKg) / nominalKg) * 100 : NaN;
}
function spreadHitValue(maxVal, minVal, threshold) {
  return maxVal - minVal >= threshold - 1e-9;
}

EK.testing = EK.testing || {};
EK.testing.calculations = { peukertC20, massLossPct, spreadHitValue };
