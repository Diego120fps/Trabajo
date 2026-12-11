using System;
using System.Configuration;
using System.Globalization;
using System.Threading;

namespace WinService
{
    /// <summary>
    /// Ejecuta una vez al día, a la hora de ExecutionTime (App.config), getSalesOrderLastDay y getTC.
    /// </summary>
    class ScheduleService
    {
        private static readonly object Sync = new object();
        private static Timer _timer;

        public static void Start()
        {
            lock (Sync)
            {
                if (_timer == null)
                    _timer = new Timer(Callback, null, Timeout.Infinite, Timeout.Infinite);
            }

            // RunOnStart = true en App.config: corre el proceso 10 segundos después de iniciar
            // el servicio (útil para probar) y luego sigue con el horario normal.
            bool runOnStart;
            bool.TryParse(ConfigurationManager.AppSettings["RunOnStart"], out runOnStart);
            if (runOnStart)
            {
                Log.Info("RunOnStart activo: el proceso se ejecutará en 10 segundos");
                lock (Sync)
                {
                    _timer.Change(TimeSpan.FromSeconds(10), Timeout.InfiniteTimeSpan);
                }
                return;
            }

            // Si ExecutionTime está mal escrito, la excepción hace que el servicio no arranque
            // (se ve en services.msc) en lugar de quedarse en un ciclo infinito.
            ScheduleNext(false);
        }

        public static void Stop()
        {
            lock (Sync)
            {
                if (_timer != null)
                {
                    _timer.Dispose();
                    _timer = null;
                }
            }
        }

        private static void ScheduleNext(bool afterRun)
        {
            string mode = (ConfigurationManager.AppSettings["Mode"] ?? "DAILY").ToUpperInvariant();
            string executionTime = ConfigurationManager.AppSettings["ExecutionTime"];
            TimeSpan time = TimeSpan.Parse(executionTime, CultureInfo.InvariantCulture);

            DateTime next = DateTime.Today.Add(time);
            // Después de una ejecución se deja un minuto de margen para no repetir el mismo día
            // si el Timer disparó unos milisegundos antes de la hora.
            DateTime now = afterRun ? DateTime.Now.AddMinutes(1) : DateTime.Now;
            if (now >= next)
                next = next.AddDays(1);

            TimeSpan wait = next - DateTime.Now;
            Log.Info("Modo " + mode + ". Próxima ejecución: " + next.ToString("yyyy-MM-dd HH:mm") +
                     string.Format(" (en {0} h {1} min)", (int)wait.TotalHours, wait.Minutes));

            lock (Sync)
            {
                if (_timer != null)
                    _timer.Change(wait, Timeout.InfiniteTimeSpan);
            }
        }

        private static void Callback(object state)
        {
            try
            {
                Log.Info("Inicio de ejecución programada");
                RunJob("getSalesOrderLastDay", Main.getSalesOrderLastDay);
                RunJob("getTC", Main.getTC);
                Log.Info("Fin de ejecución programada");
            }
            finally
            {
                try
                {
                    ScheduleNext(true);
                }
                catch (Exception ex)
                {
                    Log.Error("No se pudo programar la siguiente ejecución", ex);
                }
            }
        }

        private static void RunJob(string name, Action job)
        {
            try
            {
                job();
            }
            catch (Exception ex)
            {
                Log.Error(name + " falló", ex);
            }
        }
    }
}
