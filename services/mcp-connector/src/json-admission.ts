// Preserve the MCP facade's existing limits while sharing admission across services.
export {
  JSON_ADMISSION_LIMITS as MCP_JSON_LIMITS,
  JsonAdmissionError,
  jsonAdmissionError,
  readBoundedJsonObject,
  boundedValidationDetails,
} from "@spineworkspace/connector-utils";
