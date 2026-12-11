using System;
using System.Diagnostics;

namespace WinService
{
    /// <summary>
    /// Envoltura de tu WriteToFile.WriteToFileClass.
    /// WriteToFileClass recibe un texto con {0} (la fecha); si el mensaje trae llaves
    /// (por ejemplo un JSON de error de Domo) string.Format truena, por eso se escapan.
    /// </summary>
    internal static class Log
    {
        public static void Info(string message)
        {
            Write(message);
        }

        public static void Error(string message, Exception ex)
        {
            Write("ERROR " + message + ": " + ex);
        }

        private static void Write(string message)
        {
            string safe = (message ?? string.Empty).Replace("{", "{{").Replace("}", "}}");
            try
            {
                WriteToFile.WriteToFileClass(safe + " {0}", "WinService", "WinService");
            }
            catch (Exception ex)
            {
                // Si el archivo de log falla (permisos, archivo bloqueado) no se debe tumbar el servicio:
                // se escribe en el Visor de eventos (Registros de Windows > Aplicación, origen WinService).
                WriteEventLog("No se pudo escribir el log: " + ex.Message + Environment.NewLine + message, EventLogEntryType.Warning);
            }
        }

        public static void WriteEventLog(string message, EventLogEntryType type)
        {
            try
            {
                string text = message ?? string.Empty;
                if (text.Length > 30000)
                    text = text.Substring(0, 30000);
                EventLog.WriteEntry("WinService", text, type);
            }
            catch
            {
                // Último recurso: no hay dónde más escribir
            }
        }
    }
}
