using System;
using System.Collections.Generic;
using System.IO;
using Newtonsoft.Json;

namespace WinService
{
    /// <summary>
    /// Lee appsettings.json (el mismo formato del worker de .NET Core).
    /// Se busca junto al .exe: un servicio de Windows arranca con el directorio
    /// de trabajo en C:\Windows\System32, por eso no se usa una ruta relativa.
    /// </summary>
    public class AppSettings
    {
        public DomoSettings Domo { get; set; }
        public Dictionary<string, string> ConnectionStrings { get; set; }
        public List<DatasetConfig> Datasets { get; set; }

        public string SqlConnectionString
        {
            get
            {
                string cs;
                if (ConnectionStrings == null || !ConnectionStrings.TryGetValue("SQL", out cs) || string.IsNullOrWhiteSpace(cs))
                    throw new InvalidOperationException("Falta ConnectionStrings:SQL en appsettings.json");
                return cs;
            }
        }

        public static AppSettings Load()
        {
            string path = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "appsettings.json");
            if (!File.Exists(path))
                throw new FileNotFoundException("No se encontró appsettings.json junto al .exe del servicio", path);

            AppSettings settings = JsonConvert.DeserializeObject<AppSettings>(File.ReadAllText(path));
            if (settings == null)
                throw new InvalidOperationException("appsettings.json está vacío o no es válido");
            if (settings.Domo == null || string.IsNullOrWhiteSpace(settings.Domo.ClientId) || string.IsNullOrWhiteSpace(settings.Domo.ClientSecret))
                throw new InvalidOperationException("Faltan Domo:ClientId / Domo:ClientSecret en appsettings.json");
            if (settings.Datasets == null)
                settings.Datasets = new List<DatasetConfig>();

            return settings;
        }
    }

    public class DomoSettings
    {
        public string ClientId { get; set; }
        public string ClientSecret { get; set; }
    }

    public class DatasetConfig
    {
        public string Name { get; set; }
        public string DatasetId { get; set; }
        public string ScheduleType { get; set; }
        public string RunTime { get; set; }
        public string Table { get; set; }
        public bool UseQuery { get; set; }
    }
}
