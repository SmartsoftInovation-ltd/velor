// Courier error factories (backend-design section 9). Messages are fixed; what the
// client needs to act on goes in `data`, which the error handler sends for coded errors.
const { customError } = require("../../lib/CustomError");

const withData = (err, data) => {
  err.data = data;
  return err;
};

const shipmentExists = (shipmentId, status) =>
  withData(new customError("This order already has a shipment.", 409, "SHIPMENT_EXISTS"), {
    shipmentId: String(shipmentId),
    status,
  });

const notEligible = (reasons) =>
  withData(new customError("This order can't be booked yet.", 422, "SHIPMENT_NOT_ELIGIBLE"), { reasons });

const validationFailed = (fields, { shipmentId = null, fieldSource = "local", message } = {}) =>
  withData(
    new customError(
      message || "Steadfast can't accept these details. Fix the highlighted fields.",
      422,
      "COURIER_VALIDATION_FAILED",
    ),
    { fields, fieldSource, shipmentId },
  );

const courierDisabled = () => new customError("Courier booking is switched off right now.", 503, "COURIER_DISABLED");

// Tags an error raised during a booking with the shipment it left behind.
const withShipment = (err, shipmentId) => {
  err.data = { ...(err.data || {}), shipmentId: String(shipmentId) };
  return err;
};

module.exports = { shipmentExists, notEligible, validationFailed, courierDisabled, withShipment };
