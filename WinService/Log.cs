using System;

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
            WriteToFile.WriteToFileClass(safe + " {0}", "WinService", "WinService");
        }
    }
}
