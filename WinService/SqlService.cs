using System;
using System.Data;
using System.Data.SqlClient;

namespace WinService
{
    public class SqlService
    {
        private readonly string _connectionString;

        public SqlService(string connectionString)
        {
            _connectionString = connectionString;
        }

        /// <summary>Siguiente Priority de Data.ShipmentInTransit (MAX + 1), como en tu worker.</summary>
        public int GetNextPriority(string tableName)
        {
            using (var cn = new SqlConnection(_connectionString))
            using (var cmd = new SqlCommand("SELECT ISNULL(MAX(Priority),0)+1 FROM " + tableName, cn))
            {
                cn.Open();
                return Convert.ToInt32(cmd.ExecuteScalar());
            }
        }

        /// <summary>Inserta el DataTable con SqlBulkCopy; si se pasa priority agrega la columna Priority.</summary>
        public void BulkInsert(DataTable dt, string tableName, int? priority)
        {
            if (priority.HasValue)
            {
                if (!dt.Columns.Contains("Priority"))
                    dt.Columns.Add("Priority", typeof(int));

                foreach (DataRow row in dt.Rows)
                    row["Priority"] = priority.Value;
            }

            using (var cn = new SqlConnection(_connectionString))
            {
                cn.Open();
                using (var bulkCopy = new SqlBulkCopy(cn))
                {
                    bulkCopy.DestinationTableName = tableName;
                    bulkCopy.BulkCopyTimeout = 0;
                    bulkCopy.BatchSize = 5000;

                    foreach (DataColumn column in dt.Columns)
                        bulkCopy.ColumnMappings.Add(column.ColumnName, column.ColumnName);

                    bulkCopy.WriteToServer(dt);
                }
            }
        }

        /// <summary>Bitácora en Data.SyncLog (la misma tabla que usa tu worker).</summary>
        public void LogExecution(string datasetName, DateTime startDate, DateTime endDate, int recordsInserted, string status, string errorMessage)
        {
            const string sql = @"
                INSERT INTO Data.SyncLog (DatasetName, StartDate, EndDate, RecordsInserted, Status, ErrorMessage)
                VALUES (@DatasetName, @StartDate, @EndDate, @RecordsInserted, @Status, @ErrorMessage)";

            using (var cn = new SqlConnection(_connectionString))
            using (var cmd = new SqlCommand(sql, cn))
            {
                cmd.Parameters.Add("@DatasetName", SqlDbType.NVarChar, 500).Value = (object)datasetName ?? DBNull.Value;
                cmd.Parameters.Add("@StartDate", SqlDbType.DateTime).Value = startDate;
                cmd.Parameters.Add("@EndDate", SqlDbType.DateTime).Value = endDate;
                cmd.Parameters.Add("@RecordsInserted", SqlDbType.Int).Value = recordsInserted;
                cmd.Parameters.Add("@Status", SqlDbType.NVarChar, 50).Value = status;
                cmd.Parameters.Add("@ErrorMessage", SqlDbType.NVarChar, -1).Value = (object)errorMessage ?? DBNull.Value;

                cn.Open();
                cmd.ExecuteNonQuery();
            }
        }
    }
}
